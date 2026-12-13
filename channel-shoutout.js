/* =====================================================================
   COAST BEACON — FEATURED SHOUT-OUT CARD (channel side)  [module 6]
   Luke, Dec 12 2026: viewer photo / shout-out queue.

   Self-contained: load AFTER the channel template's main script:
     <script src="channel-shoutout.js"></script>

   Reads control.json state.shoutout = { id, name, message, photo,
   until } (until = epoch ms), written by the control-room queue's
   "Air Now". Source order: window.__controlState (fed by the
   template's ctlPoll every 10s) — checked every 1s here so the card
   hides on time; if __controlState never appears (standalone), this
   snippet polls control.json itself every 10s.

   Card animates in bottom-left (above The Pulse crawl), auto-hides
   at `until` (hard cap 120s from first sight, stale/past = never
   shown). Hidden during a severe-weather alert scene and in preview
   monitors unless &overlays=1 — same rule as the overlays pack.
   Name/message are inserted as text (never HTML); photo must be an
   http(s) URL, a relative path, or a data:image URI.
   ===================================================================== */
(function () {
  'use strict';
  if (window.__shoutoutCard) return;

  var css = '' +
    '#cb-shoutout{position:absolute;left:44px;bottom:120px;z-index:41;max-width:980px;' +
    'display:flex;gap:26px;align-items:center;background:rgba(4,12,24,.94);' +
    'border:2px solid #f5b921;border-radius:18px;padding:24px 32px 24px 24px;color:#fff;' +
    'box-shadow:0 18px 50px rgba(0,0,0,.55);pointer-events:none;' +
    'transform:translateY(140%);opacity:0;transition:transform .55s cubic-bezier(.2,.8,.3,1),opacity .4s}' +
    '#cb-shoutout.on{transform:none;opacity:1}' +
    '#cb-shoutout img{width:240px;height:240px;object-fit:cover;border-radius:14px;flex:none;background:#12233c}' +
    '#cb-shoutout .cbso-kick{color:#f5b921;font-size:24px;font-weight:900;letter-spacing:4px}' +
    '#cb-shoutout .cbso-name{font-size:56px;font-weight:900;line-height:1.05;margin:4px 0 8px}' +
    '#cb-shoutout .cbso-msg{font-size:34px;line-height:1.3;color:#dbe7f5}';
  var style = document.createElement('style'); style.textContent = css;
  (document.head || document.documentElement).appendChild(style);

  var card = document.createElement('div');
  card.id = 'cb-shoutout';
  card.innerHTML = '<img alt=""><div><div class="cbso-kick">SHOUT-OUT</div>' +
    '<div class="cbso-name"></div><div class="cbso-msg"></div></div>';
  function mount() {
    var host = document.getElementById('ctloverlay') ||
      document.getElementById('stage') || document.body;
    if (host && card.parentNode !== host) host.appendChild(card);
  }

  var shownKey = '', hideTimer = null, firstSeen = {}, expiredKeys = {};
  function photoOK(u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (/^data:image\/(png|jpe?g|gif|webp);/i.test(u)) return u; /* r5: no SVG data URIs */
    if (/^https?:\/\//i.test(u)) return u;
    if (/^[a-z0-9._\-/]+$/i.test(u) && u.indexOf('..') < 0) return u; /* relative file */
    return '';
  }
  function hide() {
    card.classList.remove('on'); shownKey = '';
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  }
  function suppressed() {
    var alert = document.getElementById('scene-alert');
    if (alert && alert.classList.contains('on')) return true;
    if (/[?&]preview=/.test(location.search) && !/[?&]overlays=1/.test(location.search)) return true;
    return false;
  }
  function apply(so) {
    mount();
    if (!so || !(so.name || so.message)) { if (shownKey) hide(); return; }
    var until = Number(so.until) || 0;
    var key = String(so.id || '') + '|' + until + '|' + (so.name || '');
    /* r5: hard cap is from FIRST SIGHT and a capped card never re-shows —
       a far-future until used to cycle back on every 120s forever */
    if (!firstSeen[key]) firstSeen[key] = Date.now();
    var capUntil = Math.min(until, firstSeen[key] + 120000);
    var remain = capUntil - Date.now();
    if (remain <= 0 || expiredKeys[key]) {
      expiredKeys[key] = 1;
      if (shownKey === key) hide();
      return;
    }
    if (key === shownKey) return;
    shownKey = key;
    card.querySelector('.cbso-name').textContent = String(so.name || '').slice(0, 80);
    card.querySelector('.cbso-msg').textContent = String(so.message || '').slice(0, 240);
    var img = card.querySelector('img'), src = photoOK(so.photo);
    if (src) { img.src = src; img.style.display = ''; }
    else { img.removeAttribute('src'); img.style.display = 'none'; }
    if (!suppressed()) card.classList.add('on');
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(function () { expiredKeys[key] = 1; hide(); }, remain);
  }
  function tick() {
    if (suppressed() && card.classList.contains('on')) card.classList.remove('on');
    else if (!suppressed() && shownKey && !card.classList.contains('on')) card.classList.add('on');
    var st = window.__controlState;
    if (st) apply(st.shoutout);
  }
  var selfPoll = null;
  function maybeSelfPoll() {
    if (window.__controlState || selfPoll) return;
    var pull = function () {
      fetch('control.json?t=' + Date.now(), { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j && j.state) apply(j.state.shoutout); })
        .catch(function () {});
    };
    pull(); selfPoll = setInterval(pull, 10000);
  }
  function init() { mount(); tick(); setInterval(tick, 1000); setTimeout(maybeSelfPoll, 12000); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.__shoutoutCard = { apply: apply, hide: hide }; /* test hook */
})();
