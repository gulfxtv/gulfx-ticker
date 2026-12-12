/* Coast Beacon — Graphics Studio (CHANNEL side)
   Module 12, Luke Dec 12 2026. Load AFTER graphics-shared.js at end of
   <body> in 24cast.html (after the relay tags if present; order vs relay
   doesn't matter — both paths funnel through ctlApplyState/__controlState).
   No template.html edits needed:
   - wraps window.ctlApplyState (ctlPoll + relay both call it by name)
   - also watches window.__controlState every 1s as a fallback
   - renders state.graphic {mode:'full'|'overlay', ...fields, shownAt,
     until, durationSec} as a 1920x1080 design layer inside #stage:
       full    = covers the whole stage (top bar, rail, crawl included)
       overlay = 1240px-wide 16:9 card over the current scene
   - auto-hides at `until`; rotation underneath is held (holdUntil) for
     full-screen so the scene doesn't change mid-graphic, then resumes
   Safety / precedence:
   - Fresh-state check: a graphic only airs while now < until, until is at
     most 150s after shownAt, and shownAt is not in the future — a stale
     control.json can never resurrect an old graphic on reload.
   - Suppressed (hidden, clock keeps running) during a severe-weather
     warning (severeMode + alerts, or the alert scene on air) and during
     Congress/gov live-lock — warnings and the live floor outrank graphics.
   - Hidden in ?preview= mode unless &overlays=1 (same rule as the pack).
   - All text via textContent in the shared renderer — never HTML. */
(function (global) {
  'use strict';
  if (!global.CB_GFX) { try { console.warn('[graphics] graphics-shared.js must load first'); } catch (e) {} return; }
  var G = global.CB_GFX;
  G.injectCSS();

  function gget(name, fallback) {
    try { var v = (0, eval)(name); return v === undefined ? fallback : v; }
    catch (e) { return fallback; }
  }
  function gset(name, value) {
    try { global.__cbgTmp = value; (0, eval)(name + '=window.__cbgTmp'); return true; }
    catch (e) { return false; }
  }

  var CSS = [
    '#cbgfx-host{position:absolute;inset:0;z-index:60;pointer-events:none;overflow:hidden;display:none}',
    '#cbgfx-host.on{display:block}',
    '#cbgfx-host .cbgfx{transform-origin:0 0;box-shadow:0 30px 90px rgba(0,0,0,.55)}',
    '#cbgfx-host.full .cbgfx{box-shadow:none}'
  ].join('\n');
  var styleEl = document.createElement('style'); styleEl.id = 'cbg-channel-css';
  styleEl.textContent = CSS; document.head.appendChild(styleEl);

  var host = null, inner = null;
  function ensureHost() {
    if (host && document.body.contains(host)) return host;
    host = document.createElement('div'); host.id = 'cbgfx-host';
    inner = document.createElement('div'); inner.id = 'cbgfx-inner';
    host.appendChild(inner);
    var stage = document.getElementById('stage') || document.body;
    stage.appendChild(host);
    return host;
  }

  var current = null;      /* normalized graphic + mode/shownAt/until */
  var currentSig = '';
  var heldUntil = 0;       /* holdUntil value we set, so we can release it */

  function normalizeAir(g) {
    if (!g || typeof g !== 'object') return null;
    var mode = (g.mode === 'full' || g.mode === 'overlay') ? g.mode : null;
    if (!mode || g.visible === false) return null;
    var now = Date.now();
    var shownAt = Number(g.shownAt) || 0;
    var until = Number(g.until) || (shownAt + (Number(g.durationSec) || 20) * 1000);
    /* fresh-state check */
    if (!shownAt || shownAt > now + 60000) return null;
    if (until <= now) return null;
    if (until - shownAt > 150000) until = shownAt + 150000; /* never stuck */
    if (until <= now) return null;
    var out = G.normalize(g);
    out.mode = mode; out.shownAt = shownAt; out.until = until;
    return out;
  }
  function suppressed() {
    try {
      var q = new URLSearchParams(location.search);
      if (q.get('preview') && !q.get('overlays')) return true;
    } catch (e) {}
    try {
      if (gget('severeMode', false) && (gget('severeAlerts', []) || []).length) return true;
      if (gget('cngLock', null) || gget('govLock', null)) return true;
      if (gget('slateOn', false)) return true; /* emergency slate outranks graphics */
    } catch (e) {}
    var alert = document.getElementById('scene-alert');
    if (alert && alert.classList.contains('on')) return true;
    return false;
  }
  function releaseHold() {
    if (!heldUntil) return;
    var cur = Number(gget('holdUntil', 0)) || 0;
    if (cur <= heldUntil + 50) gset('holdUntil', 0); /* only release our own hold */
    heldUntil = 0;
  }
  function hide() {
    if (host) { host.classList.remove('on'); host.style.display = 'none'; }
    releaseHold();
  }
  function show() {
    ensureHost();
    var sig = JSON.stringify(current);
    if (sig !== currentSig) {
      currentSig = sig;
      G.render(inner, current);
      var gfx = inner.firstChild;
      host.className = current.mode;
      host.id = 'cbgfx-host';
      if (current.mode === 'full') {
        gfx.style.transform = 'scale(1)';
        gfx.style.position = 'absolute'; gfx.style.left = '0'; gfx.style.top = '0';
      } else {
        /* card over the scene area (stage is 1920x1080; scene box sits
           left of the rail, under the top bar, above the crawl) */
        var w = 1240, scale = w / 1920;
        gfx.style.transform = 'scale(' + scale + ')';
        gfx.style.position = 'absolute';
        gfx.style.left = '80px';
        gfx.style.top = Math.max(130, (1080 - 1080 * scale) / 2 - 30) + 'px';
        gfx.style.borderRadius = '28px';
      }
    }
    host.style.display = 'block';
    host.classList.add('on');
    if (current.mode === 'full') {
      /* hold the rotation under the graphic; it resumes at until */
      var want = current.until;
      var cur = Number(gget('holdUntil', 0)) || 0;
      if (cur < want) { if (gset('holdUntil', want)) heldUntil = want; }
    }
  }
  function tick() {
    if (!current) { hide(); return; }
    if (Date.now() >= current.until) { current = null; currentSig = ''; hide(); return; }
    if (suppressed()) { if (host) { host.classList.remove('on'); host.style.display = 'none'; } return; }
    show();
  }
  function applyState(st) {
    if (!st || typeof st !== 'object') return;
    if (!('graphic' in st)) return;
    var next = normalizeAir(st.graphic);
    var sig = next ? JSON.stringify(next) : '';
    if (sig !== (current ? JSON.stringify(current) : '')) {
      current = next;
      if (!current) { currentSig = ''; hide(); }
    }
    tick();
  }

  /* wrap ctlApplyState (poll + relay funnel) */
  function wrap() {
    if (typeof global.ctlApplyState === 'function' && !global.ctlApplyState.__cbgWrapped) {
      var orig = global.ctlApplyState;
      var wrapped = function (st) {
        var r = orig.apply(this, arguments);
        try { applyState(st); } catch (e) {}
        return r;
      };
      wrapped.__cbgWrapped = true;
      global.ctlApplyState = wrapped;
      return true;
    }
    return false;
  }
  if (!wrap()) {
    var tries = 0;
    var iv = setInterval(function () { if (wrap() || ++tries > 40) clearInterval(iv); }, 300);
  }
  /* fallback watcher + expiry/suppression tick */
  var lastSeenUpdated = 0;
  setInterval(function () {
    var st = global.__controlState;
    if (st && Number(st.updated) !== lastSeenUpdated) {
      lastSeenUpdated = Number(st.updated) || 0;
      try { applyState(st); } catch (e) {}
    }
    tick();
  }, 500);

  global.__graphicsChannel = {
    _apply: applyState,
    _current: function () { return current; },
    _suppressed: suppressed,
    _tick: tick
  };
})(window);
