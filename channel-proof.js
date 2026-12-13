/* =====================================================================
   COAST BEACON — SPONSOR PROOF LOG (channel side)  [module 4]
   Luke, Dec 12 2026: proof-of-airing log for sponsors.

   Self-contained: load AFTER the channel template's main script:
     <script src="channel-proof.js"></script>
   It only OBSERVES the DOM (MutationObserver) — it never touches the
   sponsor pass, rail rotator, or control overlay logic.

   Detects three airing types:
     "scene"   full-screen sponsor scene (#scene-sponsor.on), sponsor
               name read from #spbody .spname; a name change inside
               the pass ends one airing and starts the next.
     "rail"    rail sponsor card (#railcard .sbname) flip. The
               "Advertise Your Business" recruitment card is NOT a
               sponsor and is never logged.
     "overlay" control-room sponsor card (#ctl-sponsor shown), name
               read from its span ("BROUGHT TO YOU BY\n<NAME>").

   Each finished airing is recorded as
     { id, ts, sponsor, type, durationSec }
   ts = ISO start time. Entries go to a localStorage ring buffer
   (key cb_proof_log_v1, cap 1000, oldest dropped) AND, if the relay
   module has provided window.__relayPublish, are published on the
   "proof" up-topic: __relayPublish('proof', entry). Guarded — no
   relay, no error, local log still works.

   Honest limits:
   - The log lives in THIS browser profile (the OBS browser source).
     Clearing OBS browser cache / a different machine = empty log.
     Pull it out via the control-room Proof tab (relay, live) or by
     pasting window.__proofLog.exportJSON() from OBS Interact.
   - An airing is written when it ENDS (so durationSec is real).
     pagehide/visibility-hidden flushes open airings with the
     duration so far; a hard crash mid-airing loses that one entry.
   - Preview monitors (?preview=...) never log — only the real
     program page counts, so control-room thumbnails can't inflate
     sponsor numbers.
   ===================================================================== */
(function () {
  'use strict';
  if (window.__proofLog) return; /* load once */
  var framed = false; try { framed = window.top !== window.self; } catch (e) { framed = true; }
  /* audit Dec 12: watch.html + control program monitor iframe the channel
     with no preview flag — every viewer/monitor was logging (and relay-
     publishing) sponsor airings, inflating proof totals. Only the real
     program counts: top-level (OBS) or backup.html's iframe (?backup=). */
  if (/[?&]preview=/.test(location.search) ||
      (framed && !/[?&]backup=/.test(location.search) && !/[?&]proof=1/.test(location.search))) {
    window.__proofLog = { preview: true, entries: function () { return []; } }; return; }

  var KEY = 'cb_proof_log_v1', CAP = 1000;
  var open = {}; /* type -> {sponsor, startMs} */

  function load() {
    try { var a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(-CAP))); } catch (e) { /* quota: drop half, retry once */
      try { localStorage.setItem(KEY, JSON.stringify(list.slice(-Math.floor(CAP / 2)))); } catch (e2) {}
    }
  }
  function publish(entry) {
    if (typeof window.__relayPublish !== 'function') return;
    try { window.__relayPublish('proof', entry); }
    catch (e) { try { window.__relayPublish({ topic: 'proof', entry: entry }); } catch (e2) {} }
  }
  function record(sponsor, type, startMs, endMs) {
    sponsor = String(sponsor || '').replace(/\s+/g, ' ').trim();
    if (!sponsor) return null;
    var entry = {
      id: startMs + '|' + type + '|' + sponsor,
      ts: new Date(startMs).toISOString(),
      sponsor: sponsor,
      type: type,
      durationSec: Math.max(0, Math.round((endMs - startMs) / 100) / 10)
    };
    var list = load(); list.push(entry); save(list);
    publish(entry);
    return entry;
  }
  /* start/switch/end one airing slot per type */
  function setCurrent(type, sponsor) {
    sponsor = sponsor ? String(sponsor).replace(/\s+/g, ' ').trim() : '';
    var cur = open[type];
    if (cur && cur.sponsor === sponsor) return;
    if (cur) record(cur.sponsor, type, cur.startMs, Date.now());
    open[type] = sponsor ? { sponsor: sponsor, startMs: Date.now() } : null;
  }
  function flushAll() {
    Object.keys(open).forEach(function (t) {
      if (open[t]) { record(open[t].sponsor, t, open[t].startMs, Date.now()); open[t] = null; }
    });
  }

  function text(el) { return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }

  function checkScene() {
    var scene = document.getElementById('scene-sponsor');
    if (!scene || !scene.classList.contains('on')) { setCurrent('scene', ''); return; }
    var name = text(scene.querySelector('#spbody .spname, .spname'));
    setCurrent('scene', name);
  }
  function checkRail() {
    var card = document.getElementById('railcard');
    if (!card) return;
    if (card.querySelector('.advhead') || card.classList.contains('adv')) { setCurrent('rail', ''); return; }
    setCurrent('rail', text(card.querySelector('.sbname')));
  }
  function checkOverlay() {
    var sp = document.getElementById('ctl-sponsor');
    if (!sp) return;
    var shown = sp.style.display && sp.style.display !== 'none' &&
      getComputedStyle(sp).display !== 'none';
    if (!shown) { setCurrent('overlay', ''); return; }
    var raw = text(sp.querySelector('span'));
    var name = raw.replace(/^BROUGHT TO YOU BY\s*/i, '').trim();
    /* title-case shouty overlay names so totals merge with scene/rail */
    if (name && name === name.toUpperCase()) {
      name = name.toLowerCase().replace(/\b\w/g, function (c) { return c.toUpperCase(); })
        .replace(/\bTv\b/g, 'TV').replace(/\b228\b/g, '228');
    }
    setCurrent('overlay', name);
  }
  function checkAll() { try { checkScene(); } catch (e) {} try { checkRail(); } catch (e) {} try { checkOverlay(); } catch (e) {} }

  function watch(el, opts) {
    if (!el || typeof MutationObserver === 'undefined') return;
    new MutationObserver(checkAll).observe(el, opts || { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  }
  function init() {
    watch(document.getElementById('scene-sponsor'));
    watch(document.getElementById('railcard'));
    watch(document.getElementById('ctl-sponsor'));
    checkAll();
    /* safety sweep: catches anything an observer attribute filter missed */
    setInterval(checkAll, 2000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  document.addEventListener('visibilitychange', function () { if (document.hidden) flushAll(); });
  window.addEventListener('pagehide', flushAll);

  /* OBS Interact / console access:
       copy(__proofLog.exportJSON())  -> paste into control-room Proof tab */
  window.__proofLog = {
    entries: load,
    exportJSON: function () { return JSON.stringify(load()); },
    clear: function () { try { localStorage.removeItem(KEY); } catch (e) {} },
    flush: flushAll,
    _record: record /* test hook */
  };
})();
