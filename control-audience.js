/* ============================================================
   Coast Beacon — AUDIENCE TAB / VIEWER DATA (module 13, control)
   Luke, Dec 12 2026: "add what you can especially viewer data."
   Snippet only: does NOT edit control.html. Auto-starts when
   #dock exists; or call CoastBeaconAudience.start().

   Integration (control.html, after main inline script):
     <script src="control-audience.js"></script>
   Adds an "Audience" tab to #dock .tabs (existing tab() switcher).

   Data path: subscribes (SSE) to relay UP-topic <topic>-up —
   subscribing spends NO publish quota; the control room
   aggregates locally, it never re-publishes per viewer.
   Topic from localStorage cb_relay_topic, else control.json
   state.relayTopic. No topic => tab explains setup, shows 0s.
   Also accepts window.__audience.ingest(env) (test harness /
   future relay merge) and 'cb-presence' CustomEvents.

   HONEST LABELS (in the UI, not just here):
   - Counts are PAGE INSTANCES, not people. One person with
     phone+TV = 2. One OBS instance = 1, however many watch
     downstream (Facebook/YouTube viewers are NOT in here).
   - "Watching now" = unique watch-page session IDs heard in
     the last 150s (heartbeat is 60s; 150s = 2.5 beats, so one
     missed/jittered beat doesn't flicker the count; stretched
     120s heartbeats get a 300s window via their hb field).
   - Peak/sessions today count only while THIS control browser
     is open and listening (plus whatever it already saved).
     Control closed all morning => morning viewers are missed,
     not zero. The tab says "listening since …" so that's clear.
   - Zero is zero: no smoothing, no invented baseline.

   Lease: opening the Audience tab writes
   state.audienceLease={until:+30min,intervalSec:60} via
   __saveControlState (control.json — GitHub, not ntfy quota),
   renewed every 25 min while the tab exists, so the CHANNEL
   heartbeats scene/health at 60s only while someone is
   actually looking (see channel-heartbeat.js quota design).
   Watch-page heartbeats are not lease-gated; they are budgeted
   on the viewer's own IP (180/day cap in watch.html).
   Daily totals persist in localStorage cb_audience_v1 (90 days).
   ============================================================ */
(function (global) {
  'use strict';
  var TYPES = ['watch', 'obs', 'channel', 'control'];
  function dayKey(ts) {
    var d = new Date(ts || Date.now());
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
           String(d.getDate()).padStart(2, '0');
  }
  function validEnv(env) {
    return !!env && env.v === 1 && env.kind === 'presence' &&
      typeof env.sid === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(env.sid) &&
      TYPES.indexOf(env.type) >= 0;
  }
  /* Pure aggregator — exported for node tests. Receipt time (now)
     is authoritative; sender ts is kept only for display, so a
     viewer with a wrong clock can't fake "now". */
  function createAggregator(saved) {
    var live = {}; /* sid -> {type,scene,sponsor,lastSeen,hb,sim} */
    var days = (saved && saved.days) || {};
    function day(ts) {
      var k = dayKey(ts);
      var d = days[k];
      if (!d || typeof d !== 'object') d = days[k] = {};
      if (!d.sessions || typeof d.sessions !== 'object') d.sessions = {};
      if (!d.buckets || typeof d.buckets !== 'object') d.buckets = {};
      d.peak = Number(d.peak) || 0; d.peakAt = Number(d.peakAt) || 0;
      d.simulated = Number(d.simulated) || 0;
      return d;
    }
    function windowMs(rec) { return Math.max(150000, (rec.hb || 60) * 2500); }
    function nowCounts(now) {
      var c = { watch: 0, obs: 0, channel: 0, control: 0, total: 0 };
      Object.keys(live).forEach(function (sid) {
        var r = live[sid];
        if (now - r.lastSeen <= windowMs(r)) { c[r.type]++; c.total++; }
      });
      return c;
    }
    function ingest(env, now, sim) {
      if (!validEnv(env)) return false;
      now = now || Date.now();
      live[env.sid] = { type: env.type,
        scene: typeof env.scene === 'string' ? env.scene.slice(0, 64) : null,
        sponsor: typeof env.sponsor === 'string' ? env.sponsor.slice(0, 80) : null,
        lastSeen: now, hb: Math.max(15, Math.min(1800, Number(env.hb) || 60)),
        sim: !!sim };
      var d = day(now);
      if (env.type === 'watch') d.sessions[env.sid] = 1;
      if (sim) d.simulated++;
      var c = nowCounts(now);
      if (c.watch > d.peak) { d.peak = c.watch; d.peakAt = now; }
      var minute = Math.floor(now / 60000);
      if ((d.buckets[minute] || 0) < c.watch) d.buckets[minute] = c.watch;
      return true;
    }
    function sample(now) { /* periodic tick: bucket + peak even between beats */
      var d = day(now), c = nowCounts(now), minute = Math.floor(now / 60000);
      if ((d.buckets[minute] || 0) < c.watch) d.buckets[minute] = c.watch;
      if (c.watch > d.peak) { d.peak = c.watch; d.peakAt = now; }
      return c;
    }
    function sceneOnAir(now) {
      var best = null;
      Object.keys(live).forEach(function (sid) {
        var r = live[sid];
        if ((r.type === 'channel' || r.type === 'obs') && r.scene &&
            (!best || (r.type === 'obs' && best.type !== 'obs') ||
             (r.type === best.type && r.lastSeen > best.lastSeen))) best = r; /* OBS is truth (Dec 13) */
      });
      if (!best) return null;
      return { scene: best.scene, sponsor: best.sponsor, type: best.type,
               ageSec: Math.round((now - best.lastSeen) / 1000),
               fresh: now - best.lastSeen <= windowMs(best) };
    }
    function lastChannelAt() {
      var t = 0;
      Object.keys(live).forEach(function (sid) {
        var r = live[sid];
        if (r.type === 'channel' || r.type === 'obs') t = Math.max(t, r.lastSeen);
      });
      return t;
    }
    function summary(now) {
      var d = day(now), c = nowCounts(now);
      return { counts: c, peakToday: d.peak, peakAt: d.peakAt,
        sessionsToday: Object.keys(d.sessions).length,
        simulated: d.simulated || 0, scene: sceneOnAir(now) };
    }
    function lastHour(now) {
      var d = day(now), out = [], m0 = Math.floor(now / 60000);
      /* include yesterday's tail buckets if the hour crosses midnight */
      var prev = days[dayKey(now - 3600000)];
      for (var i = 59; i >= 0; i--) {
        var m = m0 - i;
        var v = d.buckets[m];
        if (v == null && prev) v = prev.buckets[m];
        out.push({ minute: m, watch: v == null ? null : v });
      }
      return out;
    }
    function prune(now) {
      var cutoff = dayKey(now - 90 * 86400000);
      Object.keys(days).forEach(function (k) { if (k < cutoff) delete days[k]; });
    }
    return { ingest: ingest, sample: sample, summary: summary, lastHour: lastHour,
             lastChannelAt: lastChannelAt, prune: prune,
             serialize: function () { return { days: days }; }, _live: live };
  }

  function start(opts) {
    opts = opts || {};
    if (global.__audience && !opts.force) return global.__audience;
    var doc = global.document;
    if (!doc || !doc.getElementById('dock')) return null;
    var saved = null;
    try { saved = JSON.parse(global.localStorage.getItem('cb_audience_v1') || 'null'); } catch (e) {}
    var agg = createAggregator(saved);
    agg.prune(Date.now());
    var listeningSince = Date.now(), relayUp = false, es = null, backoff = 1000;
    var topic = '', server = 'https://ntfy.sh';
    try {
      topic = global.localStorage.getItem('cb_relay_topic') || '';
      if (topic === 'cb-fb7f18ea1aa3c2d61abd253929ece725') topic = ''; /* Dec 13 rotation */
      topic = topic || global.CB_DEFAULT_RELAY_TOPIC ||
        'cb-e37d4688a03b6ddeb8d6459a2c22a132';
      server = (global.localStorage.getItem('cb_relay_server') || server).replace(/\/+$/, '');
    } catch (e) {}

    /* ---- tab UI ---- */
    var tabs = doc.querySelector('#dock .tabs');
    var btn = doc.createElement('button');
    btn.dataset.tab = 'audience'; btn.textContent = 'Audience';
    btn.onclick = function () { if (typeof global.tab === 'function') global.tab('audience'); lease(true); };
    if (tabs) tabs.appendChild(btn);
    var page = doc.createElement('div');
    page.className = 'tabpage'; page.id = 'tab-audience';
    page.innerHTML =
      '<h3>Audience — viewer data</h3>' +
      '<p class="note" id="aud-status">Connecting to relay…</p>' +
      '<div style="display:flex;gap:26px;flex-wrap:wrap;align-items:flex-end;margin:16px 0">' +
      ' <div><div id="aud-now" style="font-size:64px;font-weight:900;line-height:1;color:var(--acc)">0</div>' +
      ' <div class="note">watching now<br>(watch-page instances, last 150s)</div></div>' +
      ' <div><div id="aud-peak" style="font-size:34px;font-weight:800">0</div><div class="note">peak today</div></div>' +
      ' <div><div id="aud-sessions" style="font-size:34px;font-weight:800">0</div><div class="note">watch sessions today</div></div>' +
      ' <div><div id="aud-scene" style="font-size:20px;font-weight:800">—</div><div class="note" id="aud-scene-note">scene on air (from channel heartbeat)</div></div>' +
      '</div>' +
      '<p class="note" id="aud-split"></p>' +
      '<h3>Last hour (watch instances, max per minute)</h3>' +
      '<canvas id="aud-graph" width="900" height="180" style="width:100%;max-width:900px;background:#0a101a;border:1px solid var(--edge);border-radius:10px"></canvas>' +
      '<p class="note" id="aud-graph-note"></p>' +
      '<div class="row" style="margin-top:14px;flex-wrap:wrap">' +
      '<button class="big" id="aud-lease">Counting lease: renew 30 min</button>' +
      '<button id="aud-csv">Export CSV</button>' +
      '<button id="aud-copywatch">Copy watch link</button></div>' +
      '<p class="note" style="margin-top:12px"><b>How to read this:</b> counts are <b>page instances, not people</b> ' +
      '(phone + TV = 2). OBS/channel = 1 instance however many watch downstream — Facebook/YouTube viewers are not in these numbers. ' +
      'Peak and sessions count only while this control browser is open and listening; closed control = missed viewers, not zero viewers. ' +
      'Share <b>watch.html</b> to grow the watch-page count. Heartbeat: 60s per watch page, budgeted at 180/day per viewer browser ' +
      'on free ntfy (250/day/IP) — long sessions stretch to 120s, then counting pauses; the video never does. ' +
      'Channel scene heartbeat runs at 60s only under the counting lease, so it can never starve TAKE/mute on the shared OBS/control IP. ' +
      'Self-hosted ntfy removes the budgets.</p>' +
      '<p class="note" id="aud-sim" style="color:var(--acc);font-weight:700"></p>';
    doc.getElementById('dock').appendChild(page);
    var $ = function (id) { return doc.getElementById(id); };

    function persist() {
      try { global.localStorage.setItem('cb_audience_v1', JSON.stringify(agg.serialize())); } catch (e) {}
    }
    function fmtTime(ts) { return ts ? new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—'; }
    function drawGraph(now) {
      var cv = $('aud-graph'); if (!cv) return;
      var ctx = cv.getContext('2d'), W = cv.width, H = cv.height;
      ctx.clearRect(0, 0, W, H);
      var data = agg.lastHour(now);
      var max = 1;
      data.forEach(function (p) { if (p.watch != null && p.watch > max) max = p.watch; });
      var bw = W / 60;
      ctx.fillStyle = '#f5b921';
      data.forEach(function (p, i) {
        if (p.watch == null) return; /* gap = not listening, drawn as gap */
        var h = Math.max(2, (p.watch / max) * (H - 34));
        ctx.fillRect(i * bw + 1, H - 22 - h, bw - 2, h);
      });
      ctx.fillStyle = '#93a5ba'; ctx.font = '12px system-ui';
      ctx.fillText('60 min ago', 4, H - 6);
      ctx.fillText('now', W - 30, H - 6);
      ctx.fillText('max ' + max, 4, 14);
      var gaps = data.filter(function (p) { return p.watch == null; }).length;
      $('aud-graph-note').textContent = gaps
        ? gaps + ' of the last 60 minutes have no data (control not listening then) — shown as gaps, not zeros.'
        : 'Full last hour covered.';
    }
    function render() {
      var now = Date.now(), s = agg.summary(now);
      $('aud-now').textContent = s.counts.watch;
      $('aud-peak').textContent = s.peakToday +
        (s.peakAt ? ' (' + fmtTime(s.peakAt) + ')' : '');
      $('aud-sessions').textContent = s.sessionsToday;
      $('aud-split').textContent = 'Instances heard in window — watch page: ' + s.counts.watch +
        ' · OBS: ' + s.counts.obs + ' · channel page: ' + s.counts.channel +
        ' · control room: ' + s.counts.control + ' · total: ' + s.counts.total;
      if (s.scene) {
        $('aud-scene').textContent = s.scene.scene.replace(/^scene-/, '') +
          (s.scene.sponsor ? ' — ' + s.scene.sponsor : '');
        $('aud-scene-note').textContent = s.scene.fresh
          ? 'scene on air · heartbeat ' + s.scene.ageSec + 's ago (' + s.scene.type + ')'
          : 'LAST KNOWN scene · heartbeat ' + s.scene.ageSec + 's ago — may have moved on';
      } else {
        $('aud-scene').textContent = '—';
        $('aud-scene-note').textContent = 'no channel heartbeat heard yet (lease on? relay topic set?)';
      }
      $('aud-status').textContent = !topic
        ? 'Relay topic not set up yet (Settings → Instant relay). Viewer counting is OFF — zeros below mean "not counting", not "nobody watching".'
        : (relayUp ? 'Listening on relay up-topic since ' + fmtTime(listeningSince) +
             '. Counts below cover this listening window + saved days.'
           : 'Relay reconnecting… counts cover heartbeats heard so far since ' + fmtTime(listeningSince) + '.');
      $('aud-sim').textContent = s.simulated
        ? '⚠ ' + s.simulated + ' SIMULATED test heartbeat(s) are included in today\'s numbers (test harness only).'
        : '';
      drawGraph(now);
    }
    /* LIVE MONITOR MIRROR (Luke, Dec 13: control/OBS all different).
       Every channel page runs its OWN rotation, so the monitor iframe
       can never match OBS by itself. OBS is truth: its heartbeat
       (scene + startedAt, 60s lease) drives the monitor — on each
       beat the monitor is cut to the scene OBS reported. Between
       beats it may drift a scene; the label says so honestly. */
    var mirrorScene = null;
    function mirrorMonitor(env) {
      if (!env || (env.type !== 'obs' && env.type !== 'channel') || !env.scene) return;
      var name = String(env.scene).replace(/^scene-/, '');
      var pgm = doc.getElementById('pgmname');
      if (pgm) pgm.textContent = 'OBS: ' + name + ' (heartbeat mirror)';
      var ss = doc.getElementById('ss-live');
      if (ss) ss.textContent = 'PROGRAM (OBS): ' + name;
      var note = doc.getElementById('syncnote');
      if (note) note.textContent = 'Live monitor mirrors the OBS scene from its heartbeat (up to ~60s behind). ' +
        'OBS is the truth — if they differ, trust OBS. Preview is independent until you TAKE.';
      if (env.scene === mirrorScene) return;
      mirrorScene = env.scene;
      var f = doc.getElementById('pgmframe');
      try {
        var w = f && f.contentWindow;
        if (w && typeof w.showScene === 'function') {
          var cur = w.document.querySelector('.scene.on');
          if (!cur || cur.id !== env.scene) w.showScene(env.scene);
        }
      } catch (e) {}
    }
    function ingest(env, o) {
      o = o || {};
      var ok = agg.ingest(env, o.now || Date.now(), o.sim);
      if (ok) { persist(); render(); mirrorMonitor(env); }
      return ok;
    }

    /* ---- relay subscribe (own SSE; subscribing is quota-free) ---- */
    function connect() {
      if (!topic || !global.EventSource) { render(); return; }
      try { es = new global.EventSource(server + '/' + topic + '-up/sse'); }
      catch (e) { setTimeout(connect, backoff); return; }
      var opened = false;
      es.onopen = function () { opened = true; relayUp = true; backoff = 1000; render(); };
      es.onmessage = function (e) {
        try {
          var frame = JSON.parse(e.data);
          if (frame.event !== 'message' || typeof frame.message !== 'string') return;
          var env = JSON.parse(frame.message);
          if (env.kind === 'presence') ingest(env);
          else if (env.kind === 'state' && env.scene) /* relay state = channel alive */
            ingest({ v: 1, kind: 'presence', sid: 'channel-relay', type: 'channel',
                     scene: env.scene, hb: 1800 });
        } catch (err) {}
      };
      es.onerror = function () {
        relayUp = false; try { es.close(); } catch (e) {} es = null;
        backoff = Math.min(60000, backoff * 2);
        setTimeout(connect, backoff); render();
      };
    }
    /* a rotated topic saved in control.json wins over the built-in */
    fetch('control.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var st = (j && j.state) || {};
        if (st.relayTopic && String(st.relayTopic) !== topic) {
          topic = String(st.relayTopic);
          if (es) { try { es.close(); } catch (e) {} es = null; }
          connect();
        }
        if (st.relayServer) server = String(st.relayServer).replace(/\/+$/, '');
      }).catch(function () {});
    connect();

    /* ---- counting lease (channel scene heartbeat) ---- */
    var leaseUntil = 0;
    function lease(manual) {
      if (typeof global.__saveControlState !== 'function') return;
      if (!manual && Date.now() < leaseUntil - 5 * 60000) return;
      leaseUntil = Date.now() + 30 * 60000;
      global.__saveControlState(
        { audienceLease: { until: leaseUntil, intervalSec: 60 } }, 'audience lease')
        .catch(function () {});
    }
    $('aud-lease').onclick = function () { lease(true); };
    lease(false); /* Dec 13: auto-lease so OBS scene heartbeat flows while control is open */
    setInterval(function () { lease(false); }, 25 * 60000);

    /* ---- control-room presence: sparse (5 min), budgeted ---- */
    var ctlSid = 'ctl-' + Math.random().toString(36).slice(2, 10);
    function ctlBeat() {
      var rec = { day: dayKey(Date.now()), n: 0 };
      try { var r = JSON.parse(global.localStorage.getItem('cb_ctl_beat_day') || '{}');
            if (r.day === rec.day) rec.n = r.n | 0; } catch (e) {}
      if (!topic || doc.hidden || rec.n >= 60) return; /* 60/day cap, shared IP, survives reload */
      rec.n++;
      try { global.localStorage.setItem('cb_ctl_beat_day', JSON.stringify(rec)); } catch (e) {}
      fetch(server + '/' + topic + '-up', { method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ v: 1, kind: 'presence', sid: ctlSid, type: 'control',
          scene: null, ts: Date.now(), hb: 300 }) }).catch(function () {});
      ingest({ v: 1, kind: 'presence', sid: ctlSid, type: 'control', hb: 300 });
    }
    ctlBeat(); setInterval(ctlBeat, 300000);

    /* ---- CSV export ---- */
    $('aud-csv').onclick = function () {
      var days = agg.serialize().days, rows = [['date', 'time_local', 'watch_instances_max_that_minute',
        'peak_today', 'sessions_today', 'simulated_heartbeats_today']];
      Object.keys(days).sort().forEach(function (k) {
        var d = days[k];
        Object.keys(d.buckets).sort(function (a, b) { return a - b; }).forEach(function (m) {
          rows.push([k, new Date(m * 60000).toLocaleTimeString([], { hour12: false }),
            d.buckets[m], d.peak, Object.keys(d.sessions).length, d.simulated || 0]);
        });
      });
      var csv = rows.map(function (r) { return r.join(','); }).join('\n');
      var a = doc.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = 'coast-beacon-audience-' + dayKey(Date.now()) + '.csv';
      a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    };
    $('aud-copywatch').onclick = function () {
      var url = location.origin + location.pathname.replace(/[^/]*$/, '') + 'watch.html';
      if (navigator.clipboard) navigator.clipboard.writeText(url).catch(function () {});
      if (typeof global.status === 'function') global.status('Watch link: ' + url);
    };
    global.addEventListener('cb-presence', function (e) { ingest(e.detail); });
    setInterval(function () { agg.sample(Date.now()); persist(); render(); }, 15000);
    render();

    var api = { ingest: ingest, render: render, summary: function () { return agg.summary(Date.now()); },
      lastChannelAt: agg.lastChannelAt, lease: lease, _agg: agg,
      topicSet: function () { return !!topic; } };
    global.__audience = api;
    return api;
  }
  var api = { start: start, createAggregator: createAggregator, validEnv: validEnv, dayKey: dayKey };
  global.CoastBeaconAudience = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global.document) {
    /* scripts sit at end of <body>: dock/body already parsed, start now;
       if loaded in <head>, start() returns null and we retry on DCL */
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
