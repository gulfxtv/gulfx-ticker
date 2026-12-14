/* ============================================================
   Coast Beacon — CHANNEL PRESENCE HEARTBEAT (module 13)
   + severe-warning phone-alert hook (module 14, channel side).
   Luke, Dec 12 2026. Snippet only: does NOT edit template.html.

   Integration (channel page 24cast.html, end of <body>, after
   relay-channel.js if present):
     <script src="channel-heartbeat.js"></script>
     <script>try{window.__presence=CoastBeaconPresence.start();}catch(e){}</script>

   What it sends (relay UP-topic <topic>-up):
     {v:1,kind:'presence',sid,type:'obs'|'channel',scene,
      sponsor,ts,seq,hb}
   scene = id of .scene.on (e.g. "scene-radar"); sponsor name
   when the sponsor scene is on. type 'obs' if window.obsstudio
   exists or ?obs=1, else 'channel'. OBS counts as ONE instance
   no matter how many people watch downstream (Facebook etc.
   are not counted here — honest label in the Audience tab).

   QUOTA DESIGN (the whole point): free ntfy.sh = 250
   publishes/day/IP, and the OBS machine usually shares one
   public IP with the control room, so a naive 60s channel
   heartbeat = 1,440/day would 429 and starve TAKE/mute/acks.
   Therefore LEASE-GATED:
   - No lease: one hello per page load + heartbeat every
     30 min, hard cap 24/day. Enough to prove "channel alive
     recently", cheap enough to never hurt commands.
   - Lease active (control Audience tab writes
     state.audienceLease={until,intervalSec} into control.json;
     this page already polls that into window.__controlState):
     heartbeat every intervalSec (clamp 30..300, default 60),
     daily cap 120 leased beats (~2h at 60s), then stretch to
     5 min. Control aggregating = subscribing, which does not
     spend publish quota.
   - 429 => pause up-publish 10 min. Self-hosted relay server
     (state.relayServer not ntfy.sh) => caps off.
   Preview mode and iframes (control monitors/thumbnails) never
   heartbeat unless ?presence=1 — a monitor is not a viewer.

   Severe hook: #scene-alert gaining .on => phone alert via
   state.alertTopic (see control-alerts.js), deduped by alert
   headline, 30-min cooldown, max 12/day from this page.
   Guarded: no topic => silent no-op. Never throws into rotation.
   ============================================================ */
(function (global) {
  'use strict';
  function clean(s, n) { return String(s == null ? '' : s).replace(/[<>\u0000-\u001f]/g, '').slice(0, n || 80); }
  /* pure: decide next interval + whether budget allows a beat.
     Exported for node tests. */
  function planBeat(o) {
    var lease = o.leaseUntil && o.leaseUntil > o.now;
    var selfHosted = !!o.selfHosted;
    if (o.now < (o.backoffUntil || 0)) return { send: false, nextMs: 60000, why: '429-backoff' };
    if (lease) {
      var iv = Math.max(30, Math.min(300, o.intervalSec || 60));
      if (!selfHosted && o.leasedToday >= 120) iv = Math.max(iv, 300);
      return { send: true, nextMs: iv * 1000, hb: iv, why: 'lease' };
    }
    if (!selfHosted && o.unleasedToday >= 24 && !o.hello)
      return { send: false, nextMs: 1800000, why: 'daily-cap' };
    return { send: true, nextMs: 1800000, hb: 1800, why: o.hello ? 'hello' : 'idle-30m' };
  }
  function start(opts) {
    opts = opts || {};
    var doc = opts.document || global.document;
    var fetchFn = opts.fetch || global.fetch;
    var qs = ''; try { qs = global.location.search || ''; } catch (e) {}
    var framed = false; try { framed = global.top !== global.self; } catch (e) { framed = true; }
    if ((/[?&]preview=/.test(qs) || (framed && !/[?&]backup=/.test(qs))) && !/[?&]presence=1/.test(qs)) /* backup.html OBS iframe IS program */
      return { disabled: 'preview-or-iframe', stop: function () {} };

    var type = (global.obsstudio || /[?&]obs=1/.test(qs)) ? 'obs' : 'channel';
    var sid = type + '-' + Math.random().toString(36).slice(2, 10);
    var seq = 0, timer = null, backoffUntil = 0, stopped = false;
    var lastScene = null, sceneStartedAt = Date.now(); /* Dec 13 sync: when current scene started */
    var lastAlertKey = '', lastAlertAt = 0;

    function st() { return global.__controlState || {}; }
    function topic() {
      var t = st().relayTopic || '';
      if (!t) { try { t = global.localStorage.getItem('cc24_relay_topic') || ''; } catch (e) {} }
      return /^[A-Za-z0-9_-]{16,64}$/.test(t) ? t : '';
    }
    function server() {
      return String(st().relayServer || 'https://ntfy.sh').replace(/\/+$/, '');
    }
    function selfHosted() { return !/ntfy\.sh$/.test(server().replace(/^https?:\/\//, '')); }
    function sceneNow() {
      var el = doc.querySelector('.scene.on');
      var scene = el ? el.id : null, sponsor = null;
      if (scene === 'scene-sponsor') {
        var n = doc.querySelector('#spbody .spname');
        if (n) sponsor = clean(n.textContent, 80).trim() || null;
      }
      return { scene: scene, sponsor: sponsor };
    }
    function dayRec() {
      var d = new Date(), key = d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
      var rec = { day: key, leased: 0, unleased: 0, alerts: 0 };
      try {
        var r = JSON.parse(global.localStorage.getItem('cc24_presence_day') || '{}');
        if (r.day === key) rec = { day: key, leased: r.leased | 0, unleased: r.unleased | 0, alerts: r.alerts | 0 };
      } catch (e) {}
      return rec;
    }
    function saveRec(rec) {
      try { global.localStorage.setItem('cc24_presence_day', JSON.stringify(rec)); } catch (e) {}
    }
    function publish(upTopic, env) {
      if (!fetchFn) return Promise.resolve(false);
      return fetchFn(server() + '/' + upTopic, {
        method: 'POST', body: JSON.stringify(env),
        headers: { 'Content-Type': 'text/plain' }
      }).then(function (r) {
        if (r && r.status === 429) { backoffUntil = Date.now() + 600000; return false; }
        return true;
      }).catch(function () { return true; /* simple POST: sent even if response hidden */ });
    }
    function beat(hello) {
      if (stopped) return;
      var lease = st().audienceLease || {};
      var rec = dayRec();
      var plan = planBeat({ now: Date.now(), leaseUntil: Number(lease.until) || 0,
        intervalSec: Number(lease.intervalSec) || 60, leasedToday: rec.leased,
        unleasedToday: rec.unleased, hello: !!hello, backoffUntil: backoffUntil,
        selfHosted: selfHosted() });
      clearTimeout(timer);
      timer = setTimeout(function () { beat(false); }, plan.nextMs);
      var t = topic();
      if (!plan.send || !t) return; /* relay absent: degrade silently */
      if (plan.why === 'lease') rec.leased++; else rec.unleased++;
      saveRec(rec);
      seq++;
      var s = sceneNow();
      if (s.scene !== lastScene) { lastScene = s.scene; sceneStartedAt = Date.now(); }
      publish(t + '-up', { v: 1, kind: 'presence', sid: sid, type: type,
        scene: s.scene, sponsor: s.sponsor, startedAt: sceneStartedAt, ts: Date.now(), seq: seq, hb: plan.hb });
    }
    /* ---- severe-warning phone alert (module 14) ---- */
    function severeCheck() {
      var el = doc.getElementById('scene-alert');
      if (!el || !el.classList.contains('on')) return;
      var head = '';
      var h = el.querySelector('h1,h2,.alert-title,#alert-title,b');
      if (h) head = clean(h.textContent, 120).trim();
      var key = head || 'severe';
      var now = Date.now();
      if (key === lastAlertKey && now - lastAlertAt < 1800000) return; /* 30-min dedupe */
      var at = st().alertTopic || '';
      var alertsCfg = st().alerts || {};
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(at) || alertsCfg.severe === false) return;
      var rec = dayRec();
      if (!selfHosted() && rec.alerts >= 12) return;
      lastAlertKey = key; lastAlertAt = now; rec.alerts++; saveRec(rec);
      /* ntfy JSON publish (title/priority/tags); text/plain avoids preflight */
      fetchFn(server() + '/', { method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ topic: at, title: 'Coast Beacon: severe weather on air',
          message: (head || 'Severe weather warning is on air now.') +
                   ' — scene-alert is live on the channel.',
          priority: 5, tags: ['warning'] }) }).catch(function () {});
      try { global.dispatchEvent(new CustomEvent('cb-severe-alert', { detail: { headline: head } })); } catch (e) {}
    }
    var sweep = setInterval(severeCheck, 5000);
    setInterval(function () { var sc = sceneNow().scene;
      if (sc !== lastScene) { lastScene = sc; sceneStartedAt = Date.now(); } }, 1000);
    beat(true);
    return { sid: sid, type: type, beatNow: function () { beat(false); },
      sceneNow: sceneNow, severeCheck: severeCheck,
      stop: function () { stopped = true; clearTimeout(timer); clearInterval(sweep); } };
  }
  var api = { start: start, planBeat: planBeat };
  global.CoastBeaconPresence = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
