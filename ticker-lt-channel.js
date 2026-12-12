/* Coast Beacon — Ticker Editor + Lower Third Templates (CHANNEL side)
   Modules 10+11, Luke Dec 12 2026. Load AFTER ticker-lt-templates.js,
   at end of <body> in 24cast.html. No template.html edits needed:
   - wraps window.ctlApplyState (relay + ctlPoll both call it by name)
   - replaces window.startCrawl with a speed-aware copy (loadWire calls
     it by name; same hash/anchor/seamless-loop behaviour, 168px/s default)
   - also watches window.__controlState every 2s as a belt-and-braces path
   State consumed (all optional; absent = today's behaviour untouched):
     state.ticker     {on, mode:'mix'|'replace'|'auto', speed(px/s), items:[..]}
     state.lowerThird {templateId,name,title,kicker,color,anim,visible,
                       shownAt,hideSec,until, style(legacy)}  — legacy
                       {style:'beacon|viper|gulfx|minimal'} still maps.
     state.ltTemplates [custom template defs saved from control room]
   Safety rules:
   - Custom ticker text is escaped (textContent-built spans). It is Luke's
     own copy, so it is NOT run through CHANNEL_BLOCK; auto items keep
     whatever filtering loadWire already applied (Scarlet Pearl etc.) —
     this module never un-filters or re-adds auto items.
   - Severe weather (severeMode) outranks ticker off/replace: the auto
     crawl (alerts first) shows until the warning clears.
   - Legacy ticker override (overlays.ticker + tickerText) keeps working
     only while state.ticker is absent; once the editor sends state.ticker
     it wins and the legacy override is cleared so they never fight. */
(function (global) {
  'use strict';
  if (!global.CB_LT) { try { console.warn('[ticker-lt] ticker-lt-templates.js must load first'); } catch (e) {} return; }
  var $ = function (id) { return document.getElementById(id); };
  /* script-level `let` bindings in template.html (ctlTicker, crawlItems,
     severeMode) are reachable by name from a later classic script, but not
     as window props. Indirect eval reads/writes them in global scope. */
  function gget(name, fallback) {
    try { var v = (0, eval)(name); return v === undefined ? fallback : v; }
    catch (e) { return fallback; }
  }
  function gset(name, value) {
    try { global.__cbltTmp = value; (0, eval)(name + '=window.__cbltTmp'); return true; }
    catch (e) { return false; }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function cleanItems(items) {
    if (!Array.isArray(items)) return [];
    return items.map(function (t) {
      return String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 240);
    }).filter(Boolean).slice(0, 30);
  }
  function clampSpeed(v) {
    v = Number(v); if (!isFinite(v) || v <= 0) return 168;
    return Math.max(40, Math.min(400, Math.round(v)));
  }

  /* ---------------- ticker ---------------- */
  var ticker = null;        /* normalized state.ticker, or null = legacy mode */
  var autoItems = null;     /* last auto crawlItems snapshot from loadWire */
  var crawlSpeed = 168;
  var lastSig = '';

  function normalizeTicker(t) {
    if (!t || typeof t !== 'object') return null;
    var mode = ['mix', 'replace', 'auto'].indexOf(t.mode) >= 0 ? t.mode : 'mix';
    return { on: t.on !== false, mode: mode, speed: clampSpeed(t.speed),
             items: cleanItems(t.items) };
  }
  function customHtml(items) {
    return items.map(function (t) { return '<b>◆</b> ' + esc(t); });
  }
  function effectiveItems() {
    var auto = autoItems || gget('crawlItems', []) || [];
    var severe = !!gget('severeMode', false);
    if (!ticker) return auto;
    if (severe) return auto;                       /* warnings outrank the editor */
    if (!ticker.on) return null;                   /* hide the crawl bar */
    if (ticker.mode === 'auto' || !ticker.items.length) return auto;
    var mine = customHtml(ticker.items);
    if (ticker.mode === 'replace') return mine;
    /* mix: one custom message after every 8 auto items, cycling, so Luke's
       copy is seen regularly without drowning the wire. Short auto list:
       append all custom at the end. */
    if (auto.length < 8) return auto.concat(mine);
    var out = [], ci = 0;
    auto.forEach(function (item, i) {
      out.push(item);
      if ((i + 1) % 8 === 0) out.push(mine[ci++ % mine.length]);
    });
    return out;
  }

  /* speed-aware startCrawl: behaviour copied from template.html
     (hash guard, content anchor, doubled seamless halves, time-based px/s) */
  var crawlAnim = null, crawlX = 0, crawlHash = '', crawlHalf = 0, rendering = false, tookOver = false;
  function renderCrawl(items) {
    var track = $('crawltrack'), crawl = $('crawl');
    if (!track || !crawl) return;
    if (items === null) { crawl.style.display = 'none'; return; }
    crawl.style.display = '';
    if (!items.length) return;
    var sep = ' &nbsp;<b>///</b>&nbsp; ';
    var seq = items.map(function (t) { return '<span>' + t + '</span>'; }).join(sep) + sep;
    if (seq === crawlHash && crawlAnim) return;
    var anchor = null;
    try {
      var pos = -crawlX, spans = track.querySelectorAll(':scope > span');
      for (var i = 0; i < spans.length; i++) {
        if (spans[i].offsetLeft + spans[i].offsetWidth > pos) {
          anchor = { text: spans[i].textContent, into: pos - spans[i].offsetLeft }; break;
        }
      }
    } catch (e) {}
    crawlHash = seq;
    if (!tookOver) { /* first takeover: stop template.html's own rAF loop
       (script-level crawlAnim) so two loops never fight over transform */
      tookOver = true;
      var theirs = gget('crawlAnim', null);
      if (theirs && theirs !== crawlAnim) cancelAnimationFrame(theirs);
      var theirX = gget('crawlX', null);
      if (typeof theirX === 'number' && isFinite(theirX)) crawlX = theirX;
    }
    track.innerHTML = seq;
    var win = ($('crawlwin') || {}).clientWidth || 1920, reps = 1;
    while (track.scrollWidth < win && reps < 16) { seq += seq; reps *= 2; track.innerHTML = seq; }
    track.innerHTML = seq + seq;
    crawlHalf = track.scrollWidth / 2;
    var anchored = false;
    if (anchor && anchor.text) {
      var sp2 = track.querySelectorAll(':scope > span');
      for (var j = 0; j < sp2.length; j++) {
        if (sp2[j].offsetLeft >= crawlHalf) break;
        if (sp2[j].textContent === anchor.text) {
          crawlX = -(sp2[j].offsetLeft + Math.min(anchor.into, sp2[j].offsetWidth));
          anchored = true; break;
        }
      }
    }
    if (!anchored && crawlHalf) crawlX = crawlX % crawlHalf;
    track.style.transform = 'translateX(' + crawlX + 'px)';
    if (crawlAnim) cancelAnimationFrame(crawlAnim);
    var last = performance.now();
    (function step(now) {
      now = now || performance.now();
      var dt = Math.min(250, Math.max(0, now - last)); last = now;
      crawlX -= crawlSpeed * dt / 1000;
      if (crawlHalf && crawlX <= -crawlHalf) crawlX += crawlHalf;
      track.style.transform = 'translateX(' + crawlX + 'px)';
      crawlAnim = requestAnimationFrame(step);
    })();
  }
  var origStartCrawl = typeof global.startCrawl === 'function' ? global.startCrawl : null;
  global.startCrawl = function () {
    if (rendering) return;
    /* loadWire just rebuilt crawlItems = the AUTO wire (already filtered).
       Snapshot it, then render whatever the editor state says. In legacy
       mode (no state.ticker, default speed) this is byte-for-byte the old
       crawl, just rendered by the copy above. */
    var items = gget('crawlItems', null);
    if (Array.isArray(items) && items.length) autoItems = items.slice();
    if (!ticker && crawlSpeed === 168 && origStartCrawl && !gget('severeMode', false)) {
      /* pure legacy: hand back to the original so nothing changes at all
         until Luke actually uses the ticker editor. */
      if (tookOver) { tookOver = false; crawlHash = '';
        if (crawlAnim) cancelAnimationFrame(crawlAnim); crawlAnim = null;
        gset('crawlHash', ''); /* force original to rebuild the track */ }
      origStartCrawl(); return;
    }
    rendering = true;
    try { renderCrawl(effectiveItems()); } finally { rendering = false; }
  };
  function applyTicker(t) {
    var next = normalizeTicker(t);
    var sig = JSON.stringify(next);
    if (sig === lastSig && next) return;
    lastSig = sig;
    ticker = next;
    crawlSpeed = ticker ? ticker.speed : 168;
    if (ticker) {
      gset('ctlTicker', null);                    /* stop legacy override fight */
      var track = $('crawltrack');
      if (track) delete track.dataset.ctl;
      rendering = true;
      try { renderCrawl(effectiveItems()); } finally { rendering = false; }
    } else if (tookOver) {
      var c = $('crawl'); if (c) c.style.display = '';
      global.startCrawl(); /* delegates back to original renderer */
    }
  }

  /* ---------------- lower third ---------------- */
  var ltHost = null, ltTimer = null, ltSig = '';
  function ensureHost() {
    if (ltHost && document.body.contains(ltHost)) return ltHost;
    ltHost = document.createElement('div');
    ltHost.id = 'cblt-host';
    ltHost.style.cssText = 'position:absolute;left:44px;bottom:52px;max-width:78%;' +
      'font-size:33px;z-index:41;pointer-events:none';
    var overlay = $('ctloverlay');
    (overlay || document.body).appendChild(ltHost);
    return ltHost;
  }
  function applyLT(lt, customTemplates) {
    lt = lt || {};
    var templateId = lt.templateId || global.CB_LT.LEGACY[lt.style] || null;
    if (!templateId) return;                      /* nothing ever sent: legacy untouched */
    var sig = JSON.stringify([templateId, lt.name, lt.title, lt.kicker, lt.color,
                              lt.anim, lt.visible, lt.shownAt, lt.hideSec, lt.until]);
    if (sig === ltSig) return;
    ltSig = sig;
    var legacy = $('ctl-lt');
    if (legacy) legacy.style.display = 'none';    /* new renderer owns the LT */
    var host = ensureHost();
    var shownAt = Number(lt.shownAt) || 0;
    var fresh = !shownAt || (Date.now() - shownAt < 12 * 3600e3);
    var until = Number(lt.until) || (shownAt && lt.hideSec > 0 ? shownAt + lt.hideSec * 1000 : 0);
    var show = !!(lt.visible && fresh && (lt.name || lt.title) && (!until || until > Date.now()));
    clearTimeout(ltTimer);
    /* render hidden first, then flip .on next frame so in-animation plays
       even when the previous LT was already on screen */
    global.CB_LT.render(host, { templateId: templateId, name: lt.name, title: lt.title,
      kicker: lt.kicker, color: lt.color, anim: lt.anim, visible: false,
      custom: customTemplates });
    if (show) {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { host.classList.add('on'); });
      });
      if (until) {
        ltTimer = setTimeout(function () { host.classList.remove('on'); },
                             Math.max(0, until - Date.now()));
      }
    }
  }

  /* ---------------- state plumbing ---------------- */
  function applyState(st) {
    if (!st) return;
    try { applyTicker(st.ticker); } catch (e) {}
    try { applyLT(st.lowerThird, st.ltTemplates); } catch (e) {}
  }
  var origApply = typeof global.ctlApplyState === 'function' ? global.ctlApplyState : null;
  if (origApply && !origApply.__cbltWrapped) {
    var wrapped = function (st) { origApply(st); applyState(st); };
    wrapped.__cbltWrapped = true;
    global.ctlApplyState = wrapped;
  }
  /* belt-and-braces: ctlPoll refreshes __controlState every 10s even when
     state.updated didn't change; relay patches it too. Signature guards
     inside applyTicker/applyLT make repeat applies free. Also re-checks
     severeMode flips so a warning restores the auto crawl promptly. */
  var lastSevere = !!gget('severeMode', false);
  setInterval(function () {
    var st = global.__controlState;
    if (st) applyState(st);
    var sev = !!gget('severeMode', false);
    if (sev !== lastSevere) {
      lastSevere = sev;
      if (ticker) { rendering = true;
        try { renderCrawl(effectiveItems()); } finally { rendering = false; } }
    }
  }, 2000);
  if (global.__controlState) applyState(global.__controlState);

  global.__tickerLtChannel = { applyState: applyState, effectiveItems: effectiveItems,
    _state: function () { return { ticker: ticker, speed: crawlSpeed,
      autoCount: autoItems ? autoItems.length : 0 }; } };
})(typeof window !== 'undefined' ? window : this);
