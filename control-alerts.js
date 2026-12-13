/* ============================================================
   Coast Beacon — PHONE ALERTS via ntfy (module 14, control)
   Luke, Dec 12 2026. Snippet only: does NOT edit control.html.
   Auto-starts; injects a "Phone alerts" section into
   #tab-settings (or end of body if Settings is absent).

   Integration: <script src="control-alerts.js"></script>
   Channel side severe hook lives in channel-heartbeat.js.

   Separate alert topic (NOT the relay command topic — a phone
   subscribing to the command topic would buzz on every TAKE,
   and the alert topic must never accept commands).
   Topic stored in this browser (cb_alert_topic) AND written to
   state.alertTopic + state.alerts{severe,heartbeat,guest} via
   __saveControlState so the channel page can publish severe
   alerts. TRADEOFF, plainly: control.json is in the public
   repo, so anyone who reads it can spam the alert topic until
   it's rotated (button below). They cannot send commands with
   it. If spam ever happens: Rotate, re-subscribe the phone.

   Hooks:
   - Severe warning on air: channel publishes directly
     (channel-heartbeat.js). Control is backup only: if it sees
     scene-alert via audience heartbeat AND the channel has
     been silent >3 min, it publishes instead — so no doubles.
   - Channel heartbeat lost >3 min: watchdog HERE, only while
     this control tab is open and a channel heartbeat was heard
     at least once this session (or a lease is active). One
     alert per outage + one recovery note. Control closed =
     no watchdog; the tab says so.
   - Guest connected: wraps window.cameraState(true) (Show on
     air) + exposes window.__cbAlertGuest(name) for a future
     guest-page hook. Honest: "guest shown on air", the actual
     WebRTC connect happens in the receiver page.
   Budget: max 30 alerts/day from this browser, per-kind
   cooldowns. Test button sends one real alert.
   ============================================================ */
(function (global) {
  'use strict';
  function randTopic() {
    var a = new Uint8Array(16);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(a);
    else for (var i = 0; i < 16; i++) a[i] = Math.floor(Math.random() * 256);
    return 'cb-alert-' + Array.prototype.map.call(a, function (b) {
      return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function start(opts) {
    opts = opts || {};
    if (global.__cbAlerts && !opts.force) return global.__cbAlerts;
    var doc = global.document;
    if (!doc || !doc.body) return null;
    var topic = '', server = 'https://ntfy.sh';
    var cfg = { severe: true, heartbeat: true, guest: true };
    try {
      topic = global.localStorage.getItem('cb_alert_topic') || '';
      server = (global.localStorage.getItem('cb_relay_server') || server).replace(/\/+$/, '');
      var c = JSON.parse(global.localStorage.getItem('cb_alert_cfg') || 'null');
      if (c) cfg = { severe: c.severe !== false, heartbeat: c.heartbeat !== false, guest: c.guest !== false };
    } catch (e) {}
    var sentToday = 0, sentDay = new Date().toDateString(), lastByKind = {};
    var outageAlerted = false, sawChannel = false;

    var host = doc.getElementById('tab-settings') || doc.body;
    var sec = doc.createElement('div');
    sec.id = 'cb-alerts-sec';
    sec.innerHTML =
      '<h3>Phone alerts (ntfy)</h3>' +
      '<p class="note"><b>Setup (2 min, once):</b> 1) Install the free <b>ntfy</b> app ' +
      '(App Store / Google Play). 2) In the app tap <b>+</b> and subscribe to the alert topic below ' +
      '(or open the subscribe link on the phone). 3) Hit <b>Send test alert</b> — your phone should buzz. ' +
      'Keep the topic private-ish: anyone who knows it can send you alerts (they cannot control the channel with it).</p>' +
      '<label>Alert topic</label><div class="row"><input id="cb-alert-topic" readonly placeholder="Not generated yet">' +
      '<button class="big" style="flex:0 0 auto" id="cb-alert-gen">Generate</button>' +
      '<button style="flex:0 0 auto" id="cb-alert-rotate">Rotate</button></div>' +
      '<p class="note" id="cb-alert-link" style="margin-top:8px"></p>' +
      '<label class="chk"><input type="checkbox" id="cb-alert-severe"> Severe weather warning goes on air</label>' +
      '<label class="chk"><input type="checkbox" id="cb-alert-heartbeat"> Channel heartbeat lost &gt; 3 min (watchdog runs only while this control tab is open)</label>' +
      '<label class="chk"><input type="checkbox" id="cb-alert-guest"> Guest shown on air</label>' +
      '<div class="row" style="margin-top:12px"><button class="big" id="cb-alert-test">Send test alert</button></div>' +
      '<p class="note" id="cb-alert-msg" style="margin-top:8px"></p>';
    host.appendChild(sec);
    var $ = function (id) { return doc.getElementById(id); };
    function msg(m) { $('cb-alert-msg').textContent = m; }
    function paint() {
      $('cb-alert-topic').value = topic;
      $('cb-alert-severe').checked = cfg.severe;
      $('cb-alert-heartbeat').checked = cfg.heartbeat;
      $('cb-alert-guest').checked = cfg.guest;
      var linkEl = $('cb-alert-link');
      linkEl.textContent = '';
      if (topic && /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(server) &&
          /^[A-Za-z0-9._-]{1,128}$/.test(topic)) {
        var a = doc.createElement('a');
        a.href = server + '/' + topic; a.target = '_blank'; a.rel = 'noopener';
        a.textContent = server + '/' + topic;
        linkEl.appendChild(doc.createTextNode('Subscribe link: '));
        linkEl.appendChild(a);
      } else {
        linkEl.textContent = topic
          ? 'Alert topic set (subscribe in the ntfy app by topic name).'
          : 'No alert topic yet — Generate one, then subscribe the phone.';
      }
    }
    function saveCfg() {
      try {
        global.localStorage.setItem('cb_alert_topic', topic);
        global.localStorage.setItem('cb_alert_cfg', JSON.stringify(cfg));
      } catch (e) {}
      if (topic && typeof global.__saveControlState === 'function')
        global.__saveControlState({ alertTopic: topic, alerts: cfg }, 'phone alerts')
          .catch(function () {});
      paint();
    }
    function publish(kind, title, message, priority) {
      if (!topic) { msg('Generate an alert topic first.'); return Promise.resolve(false); }
      var now = Date.now();
      if (new Date().toDateString() !== sentDay) { sentDay = new Date().toDateString(); sentToday = 0; }
      if (sentToday >= 30) { msg('Alert budget hit (30/day from this browser) — protecting the free ntfy quota.'); return Promise.resolve(false); }
      var cool = kind === 'test' ? 0 : 120000;
      if (cool && now - (lastByKind[kind] || 0) < cool) return Promise.resolve(false);
      lastByKind[kind] = now; sentToday++;
      return fetch(server + '/', { method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ topic: topic, title: title, message: message,
          priority: priority || 4, tags: kind === 'severe' ? ['warning'] : ['satellite'] }) })
        .then(function (r) {
          if (r && r.status === 429) { msg('ntfy rate-limited (free quota) — alert not sent.'); return false; }
          msg('Alert sent ' + new Date().toLocaleTimeString() + ': ' + title);
          return true;
        }).catch(function () { msg('Alert send unconfirmed (network) — check the phone.'); return false; });
    }
    $('cb-alert-gen').onclick = function () {
      if (topic && !confirm('An alert topic already exists. Generate a new one? The phone must re-subscribe.')) return;
      topic = randTopic(); saveCfg(); msg('Topic generated + saved to channel state. Subscribe the phone, then test.');
    };
    $('cb-alert-rotate').onclick = function () {
      if (!confirm('Rotate alert topic? Old topic stops working for you; re-subscribe the phone to the new one.')) return;
      topic = randTopic(); saveCfg(); msg('Rotated. Re-subscribe the phone to the new topic.');
    };
    ['severe', 'heartbeat', 'guest'].forEach(function (k) {
      $('cb-alert-' + k).onchange = function () { cfg[k] = this.checked; saveCfg(); };
    });
    $('cb-alert-test').onclick = function () {
      publish('test', 'Coast Beacon test alert',
        'If your phone buzzed, phone alerts work. — GulfX TV control room', 3);
    };
    paint();

    /* ---- guest hook ---- */
    function guestAlert(name) {
      if (!cfg.guest) return;
      publish('guest', 'Coast Beacon: guest on air',
        (name ? name + ' is' : 'A guest is') + ' now shown on the channel.');
    }
    global.__cbAlertGuest = guestAlert;
    if (typeof global.cameraState === 'function' && !global.cameraState.__cbAlertWrapped) {
      var origCam = global.cameraState;
      global.cameraState = function (vis) {
        var r = origCam.apply(this, arguments);
        if (vis) { var n = doc.getElementById('camname'); guestAlert(n ? n.value.trim() : ''); }
        return r;
      };
      global.cameraState.__cbAlertWrapped = true;
    }

    /* ---- watchdog: heartbeat lost >3min + severe backup ---- */
    function tick() {
      var aud = global.__audience;
      if (!aud || !topic) return;
      var last = aud.lastChannelAt();
      if (last) sawChannel = true;
      var now = Date.now();
      if (cfg.heartbeat && sawChannel && last && now - last > 180000 && !outageAlerted) {
        outageAlerted = true;
        publish('heartbeat', 'Coast Beacon: channel heartbeat lost',
          'No channel/OBS heartbeat for over 3 minutes (last ' +
          new Date(last).toLocaleTimeString() + '). Check OBS / the channel page.');
      } else if (outageAlerted && last && now - last <= 180000) {
        outageAlerted = false;
        publish('heartbeat-recovery', 'Coast Beacon: channel heartbeat back',
          'Channel heartbeat resumed at ' + new Date(last).toLocaleTimeString() + '.');
      }
      /* severe backup: scene-alert known but channel silent => channel
         probably couldn't publish its own alert */
      if (cfg.severe) {
        var s = aud.summary();
        if (s.scene && s.scene.scene === 'scene-alert' && !s.scene.fresh &&
            s.scene.ageSec > 180)
          publish('severe', 'Coast Beacon: severe weather on air',
            'Severe warning scene is on air (channel heartbeat stale — backup alert from control room).', 5);
      }
    }
    setInterval(tick, 30000);
    var api = { publish: publish, guestAlert: guestAlert, tick: tick,
      topic: function () { return topic; } };
    global.__cbAlerts = api;
    return api;
  }
  var api = { start: start };
  global.CoastBeaconAlerts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global.document) {
    /* scripts sit at end of <body>: dock/body already parsed, start now;
       if loaded in <head>, start() returns null and we retry on DCL */
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
