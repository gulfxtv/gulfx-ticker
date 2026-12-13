/* ============================================================
   Coast Beacon — INSTANT RELAY (channel side) + program meter
   + master mute.  Luke, Dec 12 2026: "add instant control +
   program audio meters/mute."

   Transport: ntfy.sh pub/sub. Control room POSTs a JSON envelope
   to https://ntfy.sh/<topic>; this page subscribes via
   EventSource https://ntfy.sh/<topic>/sse (WebSocket fallback
   wss://ntfy.sh/<topic>/ws if SSE never opens — WS is not
   subject to CORS). Commands apply in <2s instead of the
   control.json publish+poll lag (30-90s). control.json remains
   the fallback for every command: this module dedupes by
   command id against the existing poll (ctlCmdSeen /
   localStorage cc24_ctl_cmd), so whichever path lands first
   wins and the other is ignored.

   Locks still outrank relay: cut/video commands are handed to
   the channel's own ctlPending + ctlTry(), the exact queue the
   control.json poll uses, so severe-warning break-in and
   Congress/gov live-lock queue relay TAKEs exactly like polled
   ones (5 min, then drop). Relay is a faster wire, not a
   higher authority.

   Topic: learned from control.json state.relayTopic (fed to
   window.__controlState by ctlPoll) and cached in localStorage
   cc24_relay_topic. The topic IS the password on public ntfy —
   and control.json lives in a PUBLIC repo, so anyone who reads
   the repo can publish to the topic. That is the accepted
   tradeoff for zero-signup instant control; mitigations here:
   strict command-shape validation (allowlists below), freshness
   window, dedupe, and the locks above. Worst case for a
   stranger with the topic: they can cut scenes / mute / fire a
   cue until Luke rotates the topic in Settings (one tap;
   channel relearns via poll). They cannot run code, read the
   GitHub token, or touch files. See README.md.

   Up-topic <topic>-up: sponsor airings + state changes always;
   audio level ~2/s ONLY while a meter lease from the control
   room is active, with a per-lease message budget. Why: free
   public ntfy.sh allows 250 messages/day/IP (burst 60, refill
   1/5s). 2/s forever = 172,800/day and would 429 the command
   path too (same IP quota when control + channel share a
   network). Budget default 110 level msgs/lease (~55s at 2/s),
   sponsor/state/ack bypass the budget but obey 429 backoff.
   Self-hosted ntfy (Settings -> relay server URL) removes the
   limit: set levelBudget:0 for unlimited. See README math.

   Metering honesty: WebAudio analyser is attached ONLY when
   (a) AudioContext is actually running (attaching while
   suspended would silence program audio — never risk it),
   (b) the element's currentSrc is same-origin/blob/data
   (cross-origin media through MediaElementSource outputs
   silence in browsers — attaching would mute the broadcast),
   (c) the element is not muted-by-design (cam/NASA/NOAA).
   Otherwise level reports playing/muted state only,
   meter:'state-only', db:null. No fake levels, ever.

   Preview/iframe safety: relay is OFF in ?preview= mode and
   when embedded in an iframe (control-room monitors/thumbnails
   must not consume quota or double-publish), unless ?relay=1.
   OBS browser source + TV browser are top-level: relay on.

   Integration: load AFTER the main channel script, then
   CoastBeaconRelayChannel.start(). See README.md.
   ============================================================ */
(function (global) {
  'use strict';

  var TOPIC_RE = /^[A-Za-z0-9_-]{16,64}$/;
  var VIDEO_RE = /^[A-Za-z0-9][A-Za-z0-9._\/-]*\.mp4$/i;
  var CUE_RE = /^cues\/[a-z0-9-]+\.mp3$/;
  var DESIGN_MUTED = { camvideo: 1, nasavid: 1, noaavid: 1 };
  var CMD_TYPES = { cut: 1, video: 1, hold: 1, release: 1, resume: 1, camera: 1, slate: 1 };
  var CAM_ACTIONS = { show: 1, hide: 1, mute: 1, unmute: 1, name: 1, reset: 1 };
  var LT_STYLES = { beacon: 1, viper: 1, gulfx: 1, minimal: 1 };

  function now() { return Date.now(); }
  function clamp01(x, dflt) {
    var n = Number(x);
    if (!isFinite(n)) return dflt;
    return Math.max(0, Math.min(1, n));
  }
  function cleanText(s, max) {
    return String(s == null ? '' : s).replace(/[<>\u0000-\u001f]/g, '').slice(0, max || 80);
  }
  function rand6() {
    try {
      var a = new Uint8Array(4); (global.crypto || {}).getRandomValues
        ? global.crypto.getRandomValues(a)
        : a.forEach(function (_, i) { a[i] = Math.floor(Math.random() * 256); });
      return Array.prototype.map.call(a, function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('');
    } catch (e) { return Math.floor(Math.random() * 1e9).toString(36); }
  }
  function envId() { return now() + '-' + rand6(); }
  /* strip prototype-polluting keys from relayed state patches */
  function sanitize(obj, depth) {
    if (typeof obj === 'string') return obj.slice(0, 20000); /* r5: oversize strings capped */
    if (!obj || typeof obj !== 'object') return obj;
    if (depth > 6) return null; /* r5: was returning the raw subtree unsanitized */
    if (Array.isArray(obj)) return obj.slice(0, 50).map(function (v) { return sanitize(v, depth + 1); });
    var out = {};
    Object.keys(obj).slice(0, 60).forEach(function (k) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
      out[k] = sanitize(obj[k], depth + 1);
    });
    return out;
  }

  /* Built-in default topic (Dec 12 2026): subscribes on load with
     zero setup. Same topic in relay-control.js. Obscurity only
     (public page); cached/learned rotated topic wins. Commands
     shape-validated below; warning/Congress locks outrank. */
  var DEFAULT_TOPIC = 'cb-fb7f18ea1aa3c2d61abd253929ece725';

  function start(opts) {
    opts = opts || {};
    var doc = opts.document || global.document;
    var fetchFn = opts.fetch || global.fetch;
    var ES = opts.EventSource || global.EventSource;
    var WS = opts.WebSocket || global.WebSocket;
    var server = String(opts.server || 'https://ntfy.sh').replace(/\/+$/, '');
    var log = opts.log || function () {};
    var levelMs = Math.max(100, opts.levelMs || 500);          /* ~2/s */
    var levelBudget = opts.levelBudget == null ? 110 : opts.levelBudget; /* 0 = unlimited */
    var ackEnabled = opts.ack !== false;

    /* ---- preview / iframe gate ---- */
    var qs = '';
    try { qs = global.location.search || ''; } catch (e) {}
    var isPreview = /[?&]preview=/.test(qs);
    var isFramed = false;
    try { isFramed = global.top !== global.self; } catch (e) { isFramed = true; }
    if (!opts.force && (isPreview || isFramed) && !/[?&]relay=1/.test(qs)) {
      log('[relay] off (preview/iframe)');
      return { active: false, reason: isPreview ? 'preview' : 'iframe' };
    }

    /* ---- hooks into channel globals (script-level let/const/function
       bindings are visible by bare name to later scripts; every access
       is typeof-guarded so a renamed global degrades, never throws) ---- */
    function g(name) {
      try { return eval('typeof ' + name + " !== 'undefined' ? " + name + ' : undefined'); }
      catch (e) { return undefined; }
    }
    function setG(name, val) {
      try { eval(name + ' = val'); return true; } catch (e) { return false; }
    }
    var hooks = opts.hooks || {};
    function sceneAllowlist() {
      if (hooks.scenes) return hooks.scenes;
      var s = g('scenes'), cc = g('CC_SCENES');
      var list = [];
      if (Array.isArray(s)) list = list.concat(s);
      if (Array.isArray(cc)) list = list.concat(cc);
      return list;
    }
    function airportAllowlist() {
      var a = g('FD_AIRPORTS');
      return Array.isArray(a) ? a : ['KGPT', 'KMSY', 'KPNS', 'KMOB', 'KVPS', 'KECP', 'KBTR', 'KJAN'];
    }

    var topic = null, transport = null, es = null, ws = null;
    var backoffMs = 1000, reconnectTimer = null, watchdogTimer = null, lastEventAt = 0;
    var sseFailures = 0, stopped = false;
    var seenEnv = {}, seenOrder = [];
    var masterMuted = false, masterMuteAt = 0;
    var leaseUntil = 0, leaseLevelSent = 0, upBlockedUntil = 0;
    var relayCueAudio = null;
    var stats = { rx: 0, applied: 0, rejected: 0, deduped: 0, upSent: 0, up429: 0, reconnects: 0 };

    function rememberEnv(id) {
      if (seenEnv[id]) return false;
      seenEnv[id] = 1; seenOrder.push(id);
      if (seenOrder.length > 300) delete seenEnv[seenOrder.shift()];
      return true;
    }

    /* ================= up-topic publish ================= */
    /* Daily cap for sponsor/state/hello up-traffic (acks + levels have
       their own rules): a sponsor pass every rotation could otherwise
       eat the whole 250/day free quota and 429 the command path. */
    var upDailyCap = opts.upDailyCap == null ? 80 : opts.upDailyCap;
    function upDailyOk(kind) {
      if (upDailyCap <= 0 || (kind !== 'sponsor' && kind !== 'state' && kind !== 'proof')) return true;
      try {
        var day = new Date().toDateString();
        var rec = JSON.parse(global.localStorage.getItem('cc24_relay_up_day') || '{}');
        if (rec.day !== day) rec = { day: day, count: 0 };
        if (rec.count >= upDailyCap) return false;
        rec.count++;
        global.localStorage.setItem('cc24_relay_up_day', JSON.stringify(rec));
        return true;
      } catch (e) { return true; }
    }
    function publishUp(env, isLevel) {
      if (!topic || !fetchFn) return Promise.resolve(false);
      if (now() < upBlockedUntil) return Promise.resolve(false);
      if (!upDailyOk(env.kind)) return Promise.resolve(false);
      if (isLevel && levelBudget > 0 && leaseLevelSent >= levelBudget) return Promise.resolve(false);
      env.v = 1; env.id = env.id || envId(); env.at = env.at || now();
      var body = JSON.stringify(env);
      if (body.length > 3900) return Promise.resolve(false); /* ntfy 4096B cap */
      if (isLevel) leaseLevelSent++;
      return fetchFn(server + '/' + topic + '-up', {
        method: 'POST', body: body,
        headers: { 'Content-Type': 'text/plain' } /* simple request: no preflight */
      }).then(function (r) {
        if (r && r.status === 429) {
          stats.up429++;
          upBlockedUntil = now() + 60000; /* quota: stop up-traffic, protect commands */
          log('[relay] up-topic 429 — pausing up-publish 60s (ntfy free quota)');
          return false;
        }
        stats.upSent++;
        return true;
      }).catch(function () {
        /* CORS-blocked response still means the POST was sent (simple
           request); count as sent-unconfirmed, never retry (dupes). */
        stats.upSent++;
        return true;
      });
    }
    function publishState(extra) {
      var st = currentSource();
      var env = { kind: 'state', scene: st.scene, src: st.src, playing: st.playing,
                  muted: st.muted, masterMute: masterMuted, transport: transport };
      if (extra) Object.keys(extra).forEach(function (k) { env[k] = extra[k]; });
      return publishUp(env, false);
    }

    /* ================= master mute ================= */
    function allMedia() {
      var list = [];
      try {
        var els = doc.querySelectorAll('video,audio');
        for (var i = 0; i < els.length; i++) list.push(els[i]);
      } catch (e) {}
      var cue = g('ctlCueAudio');
      if (cue && list.indexOf(cue) < 0) list.push(cue);
      if (relayCueAudio && list.indexOf(relayCueAudio) < 0) list.push(relayCueAudio);
      return list;
    }
    function sweepMute() {
      if (!masterMuted) return;
      allMedia().forEach(function (el) { try { el.muted = true; } catch (e) {} });
    }
    function setMasterMute(muted, at) {
      muted = !!muted;
      if (at && at < masterMuteAt) return; /* stale */
      masterMuteAt = at || now();
      if (muted === masterMuted) { sweepMute(); return; }
      masterMuted = muted;
      if (muted) {
        sweepMute();
        try { var p = g('cbCameraPost'); if (p) p({ action: 'mute' }); } catch (e) {}
      } else {
        /* Unmute only what should be audible now: playing media in the
           on-air scene (or cue), excluding muted-by-design elements.
           Everything else stays muted until rotation plays it — the
           rotation unmutes audible scenes itself on play. */
        allMedia().forEach(function (el) {
          try {
            if (el.paused || el.ended) return;
            if (el.id && DESIGN_MUTED[el.id]) return;
            var scene = el.closest ? el.closest('.scene') : null;
            if (scene && !scene.classList.contains('on')) return;
            el.muted = false;
          } catch (e) {}
        });
        try {
          var p2 = g('cbCameraPost');
          if (p2 && !g('cbCamMuted')) p2({ action: 'unmute' });
        } catch (e) {}
      }
      publishState({ reason: 'master-mute' });
    }
    /* rotation code unmutes on play (sponsor/Coast Check/Congress);
       catch every play + new elements while master-muted */
    try {
      doc.addEventListener('play', function () { sweepMute(); }, true);
      if (global.MutationObserver && doc.body) {
        new global.MutationObserver(function () { sweepMute(); })
          .observe(doc.body, { childList: true, subtree: true });
      }
    } catch (e) {}
    setInterval(sweepMute, 1000);

    /* ================= metering ================= */
    var actx = null, analysers = new WeakMap(), meterBuf = null;
    var intervalPeak = 0, lastRmsDb = null, lastPeakDb = null, meterMode = 'state-only';
    function ensureCtx() {
      if (actx) {
        if (actx.state === 'suspended' && actx.resume) actx.resume().catch(function () {});
        return actx;
      }
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      try { actx = new AC(); } catch (e) { return null; }
      if (actx.state === 'suspended' && actx.resume) actx.resume().catch(function () {});
      return actx;
    }
    try {
      ['pointerdown', 'keydown'].forEach(function (ev) {
        doc.addEventListener(ev, function () { ensureCtx(); }, { passive: true });
      });
    } catch (e) {}
    function eligible(el) {
      if (!el || el.paused || el.ended) return false;
      if (el.id && DESIGN_MUTED[el.id]) return false;
      var src = el.currentSrc || el.src || '';
      if (!src) return false;
      if (/^(blob:|data:)/.test(src)) return true; /* MSE (hls.js) / inline */
      try {
        var u = new URL(src, global.location.href);
        return u.origin === global.location.origin;
      } catch (e) { return false; }
    }
    function analyserFor(el) {
      var ctx = ensureCtx();
      if (!ctx || ctx.state !== 'running') return null; /* never reroute into a suspended ctx */
      var node = analysers.get(el);
      if (node) return node;
      if (el.__cbRelayMetered) return null; /* source already created elsewhere */
      try {
        var srcNode = ctx.createMediaElementSource(el);
        var an = ctx.createAnalyser();
        an.fftSize = 2048;
        srcNode.connect(an);
        an.connect(ctx.destination); /* pass-through: program audio unchanged */
        el.__cbRelayMetered = true;
        analysers.set(el, an);
        return an;
      } catch (e) { return null; }
    }
    function currentSource() {
      var sceneEl = null, sceneId = null;
      try {
        sceneEl = doc.querySelector('.scene.on');
        sceneId = sceneEl ? sceneEl.id : null;
      } catch (e) {}
      var playing = null;
      allMedia().forEach(function (el) {
        if (playing) return;
        try {
          if (el.paused || el.ended) return;
          var sc = el.closest ? el.closest('.scene') : null;
          if (sc && !sc.classList.contains('on')) return;
          playing = el;
        } catch (e) {}
      });
      return {
        scene: sceneId,
        el: playing,
        src: playing ? (playing.id || (playing.currentSrc || '').split('/').pop() || 'media') : null,
        playing: !!playing,
        muted: playing ? !!playing.muted : null
      };
    }
    function sampleLevel() {
      var st = currentSource();
      lastRmsDb = null; lastPeakDb = null; meterMode = 'state-only';
      if (st.el && !masterMuted && !st.el.muted && eligible(st.el)) {
        var an = analyserFor(st.el);
        if (an) {
          if (!meterBuf || meterBuf.length !== an.fftSize) meterBuf = new Float32Array(an.fftSize);
          an.getFloatTimeDomainData(meterBuf);
          var sum = 0, peak = 0;
          for (var i = 0; i < meterBuf.length; i++) {
            var v = meterBuf[i]; sum += v * v;
            var a = Math.abs(v); if (a > peak) peak = a;
          }
          var rms = Math.sqrt(sum / meterBuf.length);
          lastRmsDb = rms > 0 ? Math.max(-60, 20 * Math.log10(rms)) : -60;
          intervalPeak = Math.max(intervalPeak, peak);
          lastPeakDb = intervalPeak > 0 ? Math.max(-60, 20 * Math.log10(intervalPeak)) : -60;
          meterMode = 'analyser';
        }
      }
      return st;
    }
    setInterval(function () { /* local sampling 10/s, publish 2/s in lease */
      if (now() < leaseUntil) sampleLevel();
    }, 100);
    setInterval(function () {
      if (now() >= leaseUntil || !topic) return;
      var st = sampleLevel();
      publishUp({
        kind: 'level', db: lastRmsDb == null ? null : Math.round(lastRmsDb * 10) / 10,
        peakDb: lastPeakDb == null ? null : Math.round(lastPeakDb * 10) / 10,
        meter: meterMode, scene: st.scene, src: st.src,
        playing: st.playing, muted: st.muted, masterMute: masterMuted
      }, true);
      intervalPeak = 0;
    }, levelMs);

    /* ================= sponsor airings ================= */
    var lastSponsor = '';
    setInterval(function () {
      try {
        var sc = doc.getElementById('scene-sponsor');
        if (!sc || !sc.classList.contains('on')) { lastSponsor = ''; return; }
        var nameEl = sc.querySelector('.spname');
        var name = nameEl ? cleanText(nameEl.textContent, 80).trim() : '';
        if (name && name !== lastSponsor) {
          lastSponsor = name;
          publishUp({ kind: 'sponsor', name: name, scene: 'scene-sponsor' }, false);
        }
      } catch (e) {}
    }, 1000);

    /* ================= command validation + apply ================= */
    function fresh(at) {
      var t = Number(at);
      if (!isFinite(t) || t <= 0) return false;
      if (t < 1e12) t *= 1000; /* accept epoch seconds too */
      return now() - t <= 10 * 60000 && t - now() <= 60000;
    }
    function validateCmd(cmd) {
      if (!cmd || typeof cmd !== 'object' ||
          !Object.prototype.hasOwnProperty.call(CMD_TYPES, cmd.type)) return null;
      var id = Number(cmd.id);
      /* r5: id is a Date.now() ms stamp — a huge/future id would poison
         ctlCmdSeen and dedupe every later legit TAKE forever */
      if (!Number.isInteger(id) || id <= 0 || id > now() + 60000) return null;
      if (!fresh(cmd.at)) return null;
      var out = { type: cmd.type, id: id, at: Number(cmd.at) > 1e12 ? Math.floor(cmd.at / 1000) : Number(cmd.at) };
      if (cmd.type === 'cut') {
        if (sceneAllowlist().indexOf(cmd.scene) < 0) return null;
        out.scene = cmd.scene;
        if (cmd.airport != null) {
          var apt = String(cmd.airport).toUpperCase();
          if (airportAllowlist().indexOf(apt) < 0) return null;
          out.airport = apt;
        }
        if (cmd.transition === 'fade' || cmd.transition === 'slide' || cmd.transition === 'cut')
          out.transition = cmd.transition;
      } else if (cmd.type === 'video') {
        var v = String(cmd.video || '');
        if (!VIDEO_RE.test(v) || v.indexOf('..') >= 0 || v.length > 200) return null;
        out.video = v; out.loop = !!cmd.loop;
        out.volume = clamp01(cmd.volume, 1); out.muted = !!cmd.muted;
        if (cmd.transition === 'fade' || cmd.transition === 'slide' || cmd.transition === 'cut')
          out.transition = cmd.transition;
      } else if (cmd.type === 'slate') {
        out.on = !!cmd.on;
        if (cmd.message != null) out.message = cleanText(cmd.message, 240);
      } else if (cmd.type === 'camera') {
        if (!Object.prototype.hasOwnProperty.call(CAM_ACTIONS, cmd.action)) return null;
        out.action = cmd.action;
        if (cmd.name != null) out.name = cleanText(cmd.name, 80);
      }
      return out;
    }
    function applyCmd(cmd) {
      var seen = Number(g('ctlCmdSeen')) || 0;
      if (cmd.id <= seen) { stats.deduped++; return 'deduped'; }
      /* mark seen BEFORE applying, exactly like ctlPoll, so the later
         control.json poll of the same command is a no-op */
      setG('ctlCmdSeen', cmd.id);
      try { global.localStorage.setItem('cc24_ctl_cmd', String(cmd.id)); } catch (e) {}
      if (hooks.onCommand) { hooks.onCommand(cmd); stats.applied++; return 'applied'; }
      if (cmd.type === 'hold') setG('ctlHold', true);
      else if (cmd.type === 'release' || cmd.type === 'resume') {
        setG('ctlHold', false);
        var v = doc.getElementById('ctlvid'); if (v) v.pause();
        setG('holdUntil', 0);
      } else if (cmd.type === 'slate') {
        var sf = g('slateCommand'); if (sf) sf(cmd);
      } else if (cmd.type === 'camera') {
        var f = g('cbCameraCommand'); if (f) f(cmd);
      } else if (cmd.type === 'cut' || cmd.type === 'video') {
        setG('ctlPending', cmd);
        var t = g('ctlTry'); if (t) t(); /* locks queue inside ctlTry */
      }
      stats.applied++;
      return 'applied';
    }
    function applyCue(cue) {
      if (!cue || typeof cue !== 'object' || !fresh(cue.at)) return false;
      var at = Number(cue.at) < 1e12 ? Number(cue.at) * 1000 : Number(cue.at);
      var seenAt = Number(g('ctlCueAt')) || 0;
      if (at <= seenAt) { stats.deduped++; return false; }
      if (!cue.stop && !CUE_RE.test(String(cue.file || ''))) return false;
      setG('ctlCueAt', at);
      var cur = g('ctlCueAudio');
      if (cur) try { cur.pause(); } catch (e) {}
      if (relayCueAudio) try { relayCueAudio.pause(); } catch (e) {}
      if (cue.stop) { relayCueAudio = null; setG('ctlCueAudio', null); return true; }
      var a = new global.Audio(cue.file);
      a.volume = clamp01(cue.volume, 0.9);
      a.muted = masterMuted;
      relayCueAudio = a;
      setG('ctlCueAudio', a); /* polled stop-cue can stop a relay cue */
      var p = a.play(); if (p && p.catch) p.catch(function () {});
      return true;
    }
    function applyLT(lt) {
      if (!lt || typeof lt !== 'object') return false;
      var box = doc.getElementById('ctl-lt');
      if (!box) return false;
      var style = Object.prototype.hasOwnProperty.call(LT_STYLES, lt.style) ? lt.style : 'beacon';
      var name = cleanText(lt.name, 80), title = cleanText(lt.title, 80);
      var show = !!(lt.visible && (name || title));
      box.className = show ? ('on ' + style) : style;
      var b = box.querySelector('b'), s = box.querySelector('span');
      if (b) b.textContent = name;
      if (s) s.textContent = title;
      var hideSec = Math.max(0, Math.min(60, Number(lt.hideSec) || 0));
      if (show && hideSec > 0) {
        var shownAt = Number(lt.shownAt) || now();
        var remain = shownAt + hideSec * 1000 - now();
        if (remain <= 0) box.classList.remove('on');
        else setTimeout(function () { box.classList.remove('on'); }, remain);
      }
      return true;
    }
    function applyStatePatch(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return false;
      var clean = sanitize(patch, 0);
      if (clean.relayTopic && TOPIC_RE.test(clean.relayTopic)) setTopic(clean.relayTopic);
      if (clean.masterMute && typeof clean.masterMute === 'object')
        setMasterMute(!!clean.masterMute.muted, Number(clean.masterMute.at) || now());
      if (hooks.onStatePatch) { hooks.onStatePatch(clean); return true; }
      var cur = global.__controlState || {};
      var merged = Object.assign({}, cur, clean);
      global.__controlState = merged;
      var upd = Number(clean.updated) || 0;
      if (upd > (Number(g('ctlStateAt')) || 0)) setG('ctlStateAt', upd);
      var f = g('ctlApplyState');
      if (f) f(merged);
      return true;
    }

    /* chunk reassembly (round 4): control splits >3900B envelopes
       into kind:'chunk' {cid,i,n,data} slices of the JSON. Caps:
       n<=32, total<=96KB, assemblies expire after 30s, max 4 open.
       The reassembled envelope goes through handleEnvelope normally
       (freshness/dedupe/validation all still apply). */
    var chunkBuf = {};
    function handleChunk(env) {
      var cid = String(env.cid || '');
      var i = Number(env.i), n = Number(env.n);
      if (!/^[A-Za-z0-9-]{8,48}$/.test(cid) || !isFinite(i) || !isFinite(n) ||
          n < 1 || n > 32 || i < 0 || i >= n ||
          typeof env.data !== 'string' || env.data.length > 3400) {
        stats.rejected++; return;
      }
      var t = now();
      Object.keys(chunkBuf).forEach(function (k) {
        if (t - chunkBuf[k].at > 30000) delete chunkBuf[k];
      });
      if (!chunkBuf[cid] && Object.keys(chunkBuf).length >= 4) {
        stats.rejected++; return;
      }
      var buf = chunkBuf[cid] || (chunkBuf[cid] = { at: t, n: n, parts: {}, got: 0, bytes: 0 });
      if (buf.n !== n) { delete chunkBuf[cid]; stats.rejected++; return; }
      if (buf.parts[i] == null) {
        buf.parts[i] = env.data; buf.got++; buf.bytes += env.data.length;
        if (buf.bytes > 98304) { delete chunkBuf[cid]; stats.rejected++; return; }
      }
      if (buf.got < buf.n) return;
      var full = '';
      for (var j = 0; j < buf.n; j++) full += buf.parts[j];
      delete chunkBuf[cid];
      var inner;
      try { inner = JSON.parse(full); } catch (e) { stats.rejected++; return; }
      if (!inner || inner.kind === 'chunk') { stats.rejected++; return; }
      stats.chunked = (stats.chunked || 0) + 1;
      handleEnvelope(inner);
    }

    function handleEnvelope(env) {
      stats.rx++;
      if (!env || env.v !== 1 || typeof env.kind !== 'string') { stats.rejected++; return; }
      if (!env.id || typeof env.id !== 'string' || env.id.length > 48) { stats.rejected++; return; }
      if (!fresh(env.at)) { stats.rejected++; return; }
      if (!rememberEnv(env.id)) { stats.deduped++; return; }
      if (env.kind === 'chunk') { handleChunk(env); return; }
      var result = null;
      if (env.kind === 'cmd') {
        var cmd = validateCmd(env.cmd);
        if (!cmd) { stats.rejected++; return; }
        result = applyCmd(cmd);
        if (ackEnabled) publishUp({ kind: 'ack', ackId: env.id, cmdId: cmd.id,
          cmdType: cmd.type, result: result }, false);
      } else if (env.kind === 'mute') {
        if (typeof env.muted !== 'boolean') { stats.rejected++; return; }
        setMasterMute(env.muted, Number(env.at));
        stats.applied++;
        if (ackEnabled) publishUp({ kind: 'ack', ackId: env.id, cmdType: 'mute',
          result: masterMuted ? 'muted' : 'unmuted' }, false);
      } else if (env.kind === 'cue') {
        if (applyCue(env.cue)) stats.applied++; else stats.rejected++;
      } else if (env.kind === 'lt') {
        if (applyLT(env.lowerThird)) stats.applied++; else stats.rejected++;
      } else if (env.kind === 'statePatch') {
        if (applyStatePatch(env.patch)) stats.applied++; else stats.rejected++;
      } else if (env.kind === 'lease') {
        var until = Number(env.until);
        if (isFinite(until) && until > now() && until <= now() + 300000) {
          if (leaseUntil <= now()) leaseLevelSent = 0; /* new lease, fresh budget */
          leaseUntil = until;
          publishState({ reason: 'lease' });
        }
      } else if (env.kind === 'ping') {
        publishState({ reason: 'ping', ackId: env.id });
      } else {
        stats.rejected++;
      }
    }
    function handleNtfyMessage(data) {
      /* ntfy SSE/WS frame: {id,time,event:'message',topic,message:'<envelope json>'} */
      var frame;
      try { frame = JSON.parse(data); } catch (e) { return; }
      lastEventAt = now();
      if (!frame || frame.event !== 'message' || typeof frame.message !== 'string') return;
      if (frame.message.length > 3900) { stats.rejected++; return; }
      var env;
      try { env = JSON.parse(frame.message); } catch (e) { stats.rejected++; return; }
      handleEnvelope(env);
    }

    /* ================= subscribe w/ backoff ================= */
    function scheduleReconnect() {
      if (stopped || !topic) return;
      clearTimeout(reconnectTimer);
      var wait = backoffMs + Math.floor(Math.random() * 500);
      backoffMs = Math.min(60000, backoffMs * 2);
      stats.reconnects++;
      reconnectTimer = setTimeout(connect, wait);
    }
    function connect() {
      if (stopped || !topic) return;
      disconnect(false);
      lastEventAt = now();
      var useWs = sseFailures >= 2 && WS;
      if (!useWs && ES) {
        transport = 'sse';
        try { es = new ES(server + '/' + topic + '/sse'); }
        catch (e) { sseFailures++; scheduleReconnect(); return; }
        var opened = false;
        es.onopen = function () { opened = true; backoffMs = 1000; lastEventAt = now();
          log('[relay] SSE connected'); publishState({ reason: 'hello' }); };
        es.onmessage = function (e) { handleNtfyMessage(e.data); };
        es.onerror = function () {
          if (!opened) sseFailures++;
          try { es.close(); } catch (e) {}
          es = null; transport = null;
          scheduleReconnect();
        };
      } else if (WS) {
        transport = 'ws';
        var wsUrl = server.replace(/^http/, 'ws') + '/' + topic + '/ws';
        try { ws = new WS(wsUrl); }
        catch (e) { scheduleReconnect(); return; }
        ws.onopen = function () { backoffMs = 1000; lastEventAt = now();
          log('[relay] WS connected'); publishState({ reason: 'hello' }); };
        ws.onmessage = function (e) { handleNtfyMessage(e.data); };
        ws.onerror = function () { try { ws.close(); } catch (e) {} };
        ws.onclose = function () { ws = null; transport = null; scheduleReconnect(); };
      }
    }
    function disconnect(cancelTimer) {
      if (cancelTimer) clearTimeout(reconnectTimer);
      if (es) { try { es.onmessage = es.onerror = es.onopen = null; es.close(); } catch (e) {} es = null; }
      if (ws) { try { ws.onmessage = ws.onerror = ws.onclose = ws.onopen = null; ws.close(); } catch (e) {} ws = null; }
      transport = null;
    }
    /* keepalive watchdog: ntfy sends keepalive ~45s; recycle a
       silently-dead connection after 100s of nothing */
    watchdogTimer = setInterval(function () {
      if (!topic || stopped) return;
      if ((es || ws) && now() - lastEventAt > 100000) {
        log('[relay] watchdog recycle');
        sseFailures = 0;
        disconnect(true); connect();
      }
    }, 15000);

    /* ================= topic learning ================= */
    function setTopic(t) {
      if (!TOPIC_RE.test(t || '') || t === topic) return;
      topic = t; sseFailures = 0; backoffMs = 1000;
      try { global.localStorage.setItem('cc24_relay_topic', topic); } catch (e) {}
      log('[relay] topic learned, connecting');
      connect();
    }
    if (opts.topic) setTopic(opts.topic);
    else {
      var cached = null;
      try { cached = global.localStorage.getItem('cc24_relay_topic'); } catch (e) {}
      setTopic(cached && TOPIC_RE.test(cached) ? cached : DEFAULT_TOPIC);
    }
    /* poll the state ctlPoll already fetched (no extra network):
       learn/rotate topic, apply masterMute fallback, relay server */
    var lastStateUpdated = 0;
    setInterval(function () {
      var st = global.__controlState;
      if (!st) return;
      if (st.relayTopic) setTopic(st.relayTopic);
      if (st.relayServer && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(st.relayServer)
          && st.relayServer.replace(/\/+$/, '') !== server) {
        server = st.relayServer.replace(/\/+$/, '');
        sseFailures = 0; if (topic) connect();
      }
      var upd = Number(st.updated) || 0;
      if (upd && upd !== lastStateUpdated) {
        lastStateUpdated = upd;
        if (st.masterMute && typeof st.masterMute === 'object')
          setMasterMute(!!st.masterMute.muted, Number(st.masterMute.at) || upd);
      }
    }, 2000);

    /* bridge for channel-proof.js / channel-ads.js: publish a
       proof entry on the up-topic (daily-capped like sponsor) */
    global.__relayPublish = function (kind, entry) {
      if (kind && typeof kind === 'object') { entry = kind.entry; kind = kind.topic; }
      if (kind !== 'proof' || !entry || typeof entry !== 'object') return false;
      return publishUp({ kind: 'proof', entry: sanitize(entry, 0) }, false);
    };
    return {
      active: true,
      stop: function () { stopped = true; disconnect(true); clearInterval(watchdogTimer); },
      setTopic: setTopic,
      setMasterMute: setMasterMute,
      isMasterMuted: function () { return masterMuted; },
      handleEnvelope: handleEnvelope, /* test hook */
      stats: function () {
        return Object.assign({}, stats, { topic: topic ? 'set' : null,
          transport: transport, masterMuted: masterMuted,
          leaseUntil: leaseUntil, leaseLevelSent: leaseLevelSent });
      }
    };
  }

  global.CoastBeaconRelayChannel = { start: start };
  if (typeof module !== 'undefined' && module.exports) module.exports = { start: start };
})(typeof window !== 'undefined' ? window : globalThis);
