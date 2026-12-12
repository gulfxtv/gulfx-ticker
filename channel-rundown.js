/* Coast Beacon — channel-side rundown / replay / sponsor executor.
 *
 * Loaded by the broadcast page (template.html) at integration time.
 * The control room only writes state into control.json; THIS module runs
 * the show channel-side from wall-clock timestamps, so closing the
 * control room does not kill a playing rundown.
 *
 * Host hooks (define before start(), or pass in opts.hooks):
 *   window.__cutScene(sceneId, airport)      scene / flightdeck-airport /
 *                                            countdown / overlay-alert fallback
 *   window.__playVideo(videoFile, loop)      video items
 *   window.__resumeRotation()                rundown ended / stopped
 *   window.__replayVideo(mode)               mode: 'restart' | 'back30'
 *                                            return false if current source
 *                                            is live and cannot replay
 *   window.__showSponsor(name)               sponsor card/video; host is
 *                                            responsible for returning to
 *                                            rotation/rundown afterwards
 *   window.__showOverlayAlert(item)          optional; else __cutScene('scene-alert')
 *   window.__showCountdown(item)             optional; else __cutScene('scene-countdown')
 * Lock guard (either form):
 *   window.__rundownLocked() -> false | 'severe' | 'congress' | true
 *   window.__severeWarningActive / window.__congressLive booleans
 * While locked the rundown clock FREEZES (anchor shifts on unlock) and no
 * cuts/sponsor/replay fire. A rundown never overrides a severe-weather
 * warning or a live Congress floor hold.
 *
 * State schema: see rundown-notes.md. In short, control.json:
 *   { version:1, state:{ rundown:{...}, replay:{...}, sponsor:{...} }, command }
 */
(function (root) {
  'use strict';

  var DEFAULTS = {
    pollUrl: 'control.json',   // relative to the broadcast page
    pollMs: 5000,
    lagGraceMs: 120000,        // publish lag (GitHub Pages ~30-90s): a rundown
                               // first seen this young starts when it LANDS,
                               // not when Play was clicked. Older = channel
                               // reload mid-show -> honor wall clock.
    replayMaxAgeMs: 300000,    // ignore replay commands older than this
    sponsors: ['greenowl', 'sound228', 'burgerbar', 'shirtshack', 'gulfx']
  };

  function nowDefault() { return Date.now(); }
  function clampDur(item) {
    var d = Number(item && item.durationSec);
    return isFinite(d) && d > 0 ? d : 20;
  }

  /* Pure position math. elapsedMs since rundown start (pause/lock already
   * excluded by caller). Returns {index, offsetMs, remainingMs, done}. */
  function computePosition(items, elapsedMs) {
    var acc = 0;
    for (var i = 0; i < (items || []).length; i++) {
      var durMs = clampDur(items[i]) * 1000;
      if (elapsedMs < acc + durMs) {
        return { index: i, offsetMs: elapsedMs - acc,
                 remainingMs: acc + durMs - elapsedMs, done: false };
      }
      acc += durMs;
    }
    return { index: (items || []).length, offsetMs: 0, remainingMs: 0, done: true };
  }
  function offsetOfIndex(items, idx) {
    var acc = 0;
    for (var i = 0; i < Math.min(idx, (items || []).length); i++) acc += clampDur(items[i]) * 1000;
    return acc;
  }
  function totalMs(items) { return offsetOfIndex(items, (items || []).length); }

  function createExecutor(opts) {
    opts = opts || {};
    var cfg = {};
    for (var k in DEFAULTS) cfg[k] = opts[k] != null ? opts[k] : DEFAULTS[k];
    var now = opts.now || nowDefault;
    var hooks = opts.hooks || {};
    function hook(name) {
      if (typeof hooks[name] === 'function') return hooks[name];
      if (root && typeof root[name] === 'function') return root[name];
      return null;
    }
    function locked() {
      var f = hook('__rundownLocked');
      if (f) { try { return f() || false; } catch (e) { return false; } }
      if (root && root.__severeWarningActive) return 'severe';
      if (root && root.__congressLive) return 'congress';
      return false;
    }

    var S = {
      timer: null, lastState: null,
      rundownId: null, anchorAt: null, /* wall ms when elapsed was 0 */
      currentIndex: -1, finishedId: null, lastSkipAt: 0,
      lockSince: null,
      lastReplayAt: 0,
      sponsorNext: null, sponsorIntervalMin: 0, sponsorUpdatedAt: 0,
      sponsorLastShownAt: null, sponsorLastForceAt: 0,
      log: []
    };
    function note(msg) {
      S.log.push(msg);
      if (opts.onLog) try { opts.onLog(msg); } catch (e) {}
      else if (root && root.console) root.console.log('[rundown] ' + msg);
    }

    function cutToItem(item, index) {
      S.currentIndex = index;
      if (!item) return;
      note('item ' + index + ': ' + item.type + ' ' + (item.label || ''));
      try {
        if (item.type === 'video') {
          var pv = hook('__playVideo');
          if (pv) pv(item.videoFile, !!item.loop);
          else note('no __playVideo hook — cannot play ' + item.videoFile);
        } else if (item.type === 'flightdeck-airport') {
          var cs1 = hook('__cutScene');
          if (cs1) cs1(item.sceneId || 'scene-flightdeck', item.airport || null);
        } else if (item.type === 'overlay-alert') {
          var oa = hook('__showOverlayAlert');
          if (oa) oa(item);
          else { var cs2 = hook('__cutScene'); if (cs2) cs2('scene-alert', null); }
        } else if (item.type === 'countdown') {
          var cd = hook('__showCountdown');
          if (cd) cd(item);
          else { var cs3 = hook('__cutScene'); if (cs3) cs3(item.sceneId || 'scene-countdown', null); }
        } else { /* scene */
          var cs4 = hook('__cutScene');
          if (cs4) cs4(item.sceneId, item.airport || null);
          else note('no __cutScene hook — cannot cut to ' + item.sceneId);
        }
      } catch (e) { note('hook error on item ' + index + ': ' + e.message); }
    }

    function finishRundown(rd, why) {
      if (S.finishedId === rd.id) return;
      S.finishedId = rd.id;
      S.currentIndex = -1;
      note('rundown ' + why + ' -> resume rotation');
      var rr = hook('__resumeRotation');
      if (rr) try { rr(); } catch (e) { note('__resumeRotation error: ' + e.message); }
    }

    function tickRundown(rd, t, isLocked) {
      if (!rd || !rd.items || !rd.items.length) return;
      if (rd.status === 'stopped' || rd.status === 'ended') {
        if (S.rundownId === rd.id) finishRundown(rd, rd.status);
        return;
      }
      if (rd.status !== 'playing' && rd.status !== 'paused') return;
      if (S.finishedId === rd.id) return; /* ended locally; file still says playing */

      if (S.rundownId !== rd.id) {         /* new show */
        S.rundownId = rd.id;
        S.currentIndex = -1;
        S.lastSkipAt = Number(rd.skipAt) || 0;
        var startedAt = Number(rd.startedAt) || t;
        /* Young at first sight = publish lag: start on landing.
           Old at first sight = channel reload: honor wall clock. */
        S.anchorAt = (t - startedAt <= cfg.lagGraceMs && rd.status === 'playing')
          ? t : startedAt;
        note('rundown "' + (rd.name || rd.id) + '" ' + rd.status +
             ', ' + rd.items.length + ' items, anchor ' +
             (S.anchorAt === t ? 'on landing' : 'wall clock'));
      }

      /* Skip: rebase so the target item starts when the skip LANDS. */
      if (rd.skipToIndex != null && Number(rd.skipAt) > S.lastSkipAt) {
        S.lastSkipAt = Number(rd.skipAt);
        var target = Math.max(0, Math.min(Number(rd.skipToIndex), rd.items.length));
        S.anchorAt = t - offsetOfIndex(rd.items, target);
        S.currentIndex = -1;
        note('skip -> item ' + target);
        if (target >= rd.items.length) { finishRundown(rd, 'skipped past end'); return; }
      }

      /* Pause: control sets status:'paused', pausedAt. On resume it shifts
         startedAt forward by the paused span and clears pausedAt (see
         control-rundown.js). Channel-side we freeze at pausedAt, and if
         startedAt moved while we were paused, follow it. */
      if (rd.status === 'paused') {
        var pausedAt = Number(rd.pausedAt) || t;
        if (S._pausedAnchor == null) {
          S._pausedAnchor = S.anchorAt;
          S._pausedStartedAt = Number(rd.startedAt) || null;
        }
        var frozenElapsed = Math.max(0, pausedAt - S.anchorAt);
        var posP = computePosition(rd.items, frozenElapsed);
        if (!posP.done && posP.index !== S.currentIndex && !isLocked) {
          cutToItem(rd.items[posP.index], posP.index);
        }
        return;
      }
      if (S._pausedAnchor != null) {       /* just resumed */
        var shift = (Number(rd.startedAt) || 0) - (S._pausedStartedAt || 0);
        if (shift > 0) S.anchorAt = S._pausedAnchor + shift;
        else S.anchorAt = S._pausedAnchor + Math.max(0, t - (Number(rd.pausedAt) || t));
        S._pausedAnchor = null; S._pausedStartedAt = null;
        note('resumed, anchor shifted');
      }

      /* Lock freeze: severe warning / Congress hold. Clock stops; on
         unlock the anchor shifts so the show resumes where it froze. */
      if (isLocked) {
        if (S.lockSince == null) { S.lockSince = t; note('locked (' + isLocked + ') — rundown frozen'); }
        return;
      }
      if (S.lockSince != null) {
        S.anchorAt += t - S.lockSince;
        S.lockSince = null;
        S.currentIndex = -1;               /* re-cut current item after break-in */
        note('unlocked — rundown resumes');
      }

      var elapsed = t - S.anchorAt;
      if (elapsed < 0) return;             /* startedAt in the future */
      var pos = computePosition(rd.items, elapsed);
      if (pos.done) { finishRundown(rd, 'ended'); return; }
      if (pos.index !== S.currentIndex) cutToItem(rd.items[pos.index], pos.index);
    }

    function tickReplay(rp, t, isLocked) {
      if (!rp || !rp.at) return;
      var at = Number(rp.at);
      if (at <= S.lastReplayAt) return;
      S.lastReplayAt = at;                 /* consume even if we decline */
      if (t - at > cfg.replayMaxAgeMs) { note('replay ignored (stale)'); return; }
      if (isLocked) { note('replay ignored (locked: ' + isLocked + ')'); return; }
      var mode = rp.mode === 'back30' ? 'back30' : 'restart';
      var fn = hook('__replayVideo');
      if (!fn) { note('replay ' + mode + ': no __replayVideo hook'); return; }
      var ok;
      try { ok = fn(mode); } catch (e) { note('__replayVideo error: ' + e.message); return; }
      /* Honest limit: live scenes (radar, Congress, cameras) have no
         buffer to replay. Host returns false; we just log it. */
      note('replay ' + mode + (ok === false ? ' declined by host (live source?)' : ' fired'));
    }

    function sponsorDueAt(t) {
      if (!S.sponsorNext) return false;
      if (S.sponsorLastForceAt && S._forcePending) return true;
      if (!S.sponsorIntervalMin || S.sponsorIntervalMin <= 0) return false;
      if (S.sponsorLastShownAt == null) return false;
      return t - S.sponsorLastShownAt >= S.sponsorIntervalMin * 60000;
    }

    function tickSponsor(sp, t, isLocked, rundownPlaying) {
      /* Tolerate the legacy string form (state.sponsor:'greenowl' from the
         old Sources tab) — ignore it; integration migrates that field. */
      if (!sp || typeof sp !== 'object') return;
      var updatedAt = Number(sp.updatedAt) || 0;
      if (updatedAt > S.sponsorUpdatedAt) {
        S.sponsorUpdatedAt = updatedAt;
        if (sp.next) S.sponsorNext = sp.next;
        if (sp.intervalMin != null) S.sponsorIntervalMin = Number(sp.intervalMin) || 0;
        if (S.sponsorLastShownAt == null) S.sponsorLastShownAt = t;
        note('sponsor config: next=' + S.sponsorNext +
             ' every ' + S.sponsorIntervalMin + ' min');
      }
      if (sp.forceAt && Number(sp.forceAt) > S.sponsorLastForceAt) {
        S.sponsorLastForceAt = Number(sp.forceAt);
        S._forcePending = true;
        if (sp.next) S.sponsorNext = sp.next;
      }
      if (!sponsorDueAt(t) || isLocked) return;
      /* Interval sponsors wait for a gap; Force Now is operator intent
         and fires even mid-rundown (host returns to the show after). */
      if (rundownPlaying && !S._forcePending) return;
      var name = S.sponsorNext;
      var fn = hook('__showSponsor');
      S._forcePending = false;
      S.sponsorLastShownAt = t;
      if (fn) { try { fn(name); } catch (e) { note('__showSponsor error: ' + e.message); } }
      else note('sponsor due (' + name + ') but no __showSponsor hook');
      note('sponsor shown: ' + name);
      /* Advance rotation unless control re-pins a different next. */
      var list = cfg.sponsors || [];
      var i = list.indexOf(name);
      if (i >= 0 && list.length > 1) S.sponsorNext = list[(i + 1) % list.length];
    }

    /* One evaluation pass. state = control.json .state object.
       Exposed for tests / hosts that already poll control.json. */
    function tick(state, t) {
      t = t != null ? t : now();
      S.lastState = state || {};
      var isLocked = locked();
      var rd = S.lastState.rundown;
      tickRundown(rd, t, isLocked);
      tickReplay(S.lastState.replay, t, isLocked);
      var playing = !!(rd && rd.status === 'playing' && S.finishedId !== rd.id);
      tickSponsor(S.lastState.sponsor, t, isLocked, playing);
      return status(t);
    }

    function status(t) {
      t = t != null ? t : now();
      var rd = S.lastState && S.lastState.rundown;
      var out = { rundownId: S.rundownId, currentIndex: S.currentIndex,
                  locked: locked(), sponsorNext: S.sponsorNext,
                  sponsorDue: sponsorDueAt(t) };
      if (rd && rd.items && S.anchorAt != null && S.finishedId !== rd.id) {
        var effNow = rd.status === 'paused' ? (Number(rd.pausedAt) || t) : t;
        out.position = computePosition(rd.items, Math.max(0, effNow - S.anchorAt));
        out.totalMs = totalMs(rd.items);
      }
      return out;
    }

    function pollOnce() {
      var getState = opts.getState || (root && root.__getControlState);
      if (typeof getState === 'function') {
        try { tick(getState() || {}); } catch (e) { note('getState error: ' + e.message); }
        return;
      }
      if (root && root.__controlState) { tick(root.__controlState); return; }
      if (typeof fetch !== 'function') return;
      fetch(cfg.pollUrl + '?t=' + now(), { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (j) { tick((j && j.state) || {}); })
        .catch(function () { /* keep last state; next poll retries */ });
    }

    function start() {
      if (S.timer) return api;
      pollOnce();
      S.timer = setInterval(pollOnce, cfg.pollMs);
      return api;
    }
    function stop() { if (S.timer) clearInterval(S.timer); S.timer = null; }

    var api = {
      start: start, stop: stop, tick: tick, status: status,
      pollOnce: pollOnce, _state: S,
      sponsorDue: function () { return sponsorDueAt(now()); }
    };
    return api;
  }

  var singleton = null;
  var exported = {
    create: createExecutor,
    computePosition: computePosition,
    offsetOfIndex: offsetOfIndex,
    totalMs: totalMs,
    DEFAULTS: DEFAULTS,
    /* Convenience singleton for the broadcast page. */
    start: function (opts) {
      if (!singleton) singleton = createExecutor(opts);
      singleton.start();
      if (root) {
        root.__sponsorDue = function () { return singleton.sponsorDue(); };
        root.__rundownStatus = function () { return singleton.status(); };
      }
      return singleton;
    },
    stop: function () { if (singleton) singleton.stop(); }
  };

  if (root) root.CoastBeaconRundownChannel = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
