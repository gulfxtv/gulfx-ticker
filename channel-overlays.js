/* Coast Beacon — channel overlays pack (Luke, Dec 12, 2026: "add all
   except ship traffic"). Channel-side module, loaded by the 24cast page
   at integration:  <script src="channel-overlays.js"></script>
   Reads window.__controlState (integration feeds it from its control.json
   polling; accepts either the full control.json object or its .state).
   If __controlState is absent this module self-polls control.json every
   10s, same cadence as the existing control layer.
   Renders: scoreboard scorebug, weather-alert takeover, countdown,
   featured chat comment, sponsor card. Schema + integration notes:
   tmp-work/addall/overlays-notes.md (repo copy: see control panel file).
   Navy/gold, TV-readable, slide/fade only, NO backdrop blur (lite-safe).
   Root z-index 41 — just above the existing #ctloverlay (40). The real
   NWS warning break-in MUST stay above this pack: integration either
   raises the warning layer above 41 or calls
   window.__overlaysPack.setSuppressed(true) while a warning airs. */
(function () {
  'use strict';
  if (window.__overlaysPack) return;

  var SPONSORS = {
    greenowl:   { name: 'Green Owl Services Pest Control', logo: 'sponsor-greenowl.jpg',
                  tagline: 'Eco-friendly, pet-safe pest control — zero contracts',
                  line: 'OwlGreenServices.com · (228) 641-2256' },
    sound228:   { name: 'The Sound 228', logo: 'sponsor-sound228.jpg',
                  tagline: "The Coast's rock & metal soundtrack",
                  line: '@thesound228 — Facebook · Instagram · TikTok' },
    burgerbar:  { name: 'The Burger Bar', logo: 'sponsor-burgerbar.jpg',
                  tagline: 'Official sponsor of Coast Beacon',
                  line: 'Follow The Burger Bar on Facebook · TikTok @theburgerbar228' },
    shirtshack: { name: 'Shirt Shack', logo: 'sponsor-shirtshack.jpg',
                  tagline: 'Official sponsor of Coast Beacon',
                  line: 'Follow Shirt Shack on Facebook — @ShirtShackBiloxi' },
    gulfx:      { name: 'GulfX TV', logo: null, /* house: channel topbar logo */
                  tagline: 'Coast Beacon — always on',
                  line: 'gulfxtv.com' }
  };

  var CSS = [
    '#cbov-root{position:absolute;inset:0;z-index:41;pointer-events:none;overflow:hidden;',
    ' font-family:"Segoe UI",Arial,Helvetica,sans-serif;color:#eaf2fb}',
    '#cbov-root.cbov-fixed{position:fixed}',
    '#cbov-root.cbov-suppressed{display:none}',
    '.cbov-card{position:absolute;opacity:0;visibility:hidden;',
    ' transition:opacity .45s ease,transform .55s cubic-bezier(.2,.8,.3,1),visibility 0s linear .55s}',
    '.cbov-card.cbov-on{opacity:1;visibility:visible;transition:opacity .45s ease,transform .55s cubic-bezier(.2,.8,.3,1)}',
    /* ---- scorebug ---- */
    '#cbov-score{left:36px;bottom:36px;transform:translateY(130%);display:flex;align-items:stretch;',
    ' background:rgba(4,12,24,.94);border:2px solid rgba(245,185,33,.75);border-radius:14px;overflow:hidden;',
    ' box-shadow:0 18px 50px rgba(0,0,0,.55)}',
    '#cbov-score.cbov-on{transform:none}',
    '.cbov-team{display:flex;align-items:center;gap:16px;padding:14px 20px;min-width:250px}',
    '.cbov-team .cbov-chip{width:16px;align-self:stretch;border-radius:5px;background:#f5b921}',
    '.cbov-team .cbov-tname{font-size:34px;font-weight:800;letter-spacing:1px;color:#fff;',
    ' white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:300px}',
    '.cbov-team .cbov-tscore{margin-left:auto;font-size:56px;font-weight:900;color:#fff;line-height:1;',
    ' font-variant-numeric:tabular-nums}',
    '.cbov-mid{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;',
    ' padding:10px 22px;background:#0b2447;border-left:2px solid rgba(245,185,33,.5);',
    ' border-right:2px solid rgba(245,185,33,.5);min-width:170px}',
    '.cbov-mid .cbov-period{font-size:24px;font-weight:800;letter-spacing:3px;color:#f5b921;white-space:nowrap}',
    '.cbov-mid .cbov-gclock{font-size:46px;font-weight:900;color:#fff;line-height:1.05;',
    ' font-variant-numeric:tabular-nums}',
    '.cbov-mid .cbov-gclock.cbov-zero{color:#f5b921;animation:cbovpulse 1s ease-in-out infinite}',
    '@keyframes cbovpulse{50%{opacity:.35}}',
    /* ---- featured comment ---- */
    '#cbov-comment{left:36px;bottom:196px;max-width:640px;transform:translateX(-115%);',
    ' background:rgba(4,12,24,.94);border-left:10px solid #f5b921;border-radius:12px;',
    ' padding:20px 28px 22px;box-shadow:0 18px 50px rgba(0,0,0,.55)}',
    '#cbov-comment.cbov-on{transform:none}',
    '#cbov-comment .cbov-ckick{font-size:20px;font-weight:800;letter-spacing:3px;color:#f5b921}',
    '#cbov-comment .cbov-cname{font-size:36px;font-weight:800;color:#fff;margin-top:4px}',
    '#cbov-comment .cbov-cmsg{font-size:31px;line-height:1.3;color:#dbeafe;margin-top:6px;',
    ' overflow-wrap:break-word}',
    /* ---- sponsor card ---- */
    '#cbov-sponsor{right:36px;bottom:36px;width:380px;transform:translateY(130%);text-align:center;',
    ' background:rgba(4,12,24,.95);border:2px solid rgba(245,185,33,.75);border-radius:16px;',
    ' padding:22px 26px 24px;box-shadow:0 18px 50px rgba(0,0,0,.55)}',
    '#cbov-sponsor.cbov-on{transform:none}',
    '#cbov-sponsor .cbov-skick{font-size:20px;font-weight:800;letter-spacing:3px;color:#f5b921}',
    '#cbov-sponsor img{display:block;margin:14px auto 10px;max-width:300px;max-height:170px;',
    ' object-fit:contain;border-radius:10px}',
    '#cbov-sponsor .cbov-sname{font-size:34px;font-weight:900;color:#fff;line-height:1.1}',
    '#cbov-sponsor .cbov-stag{font-size:24px;color:#9fc2e8;margin-top:6px;line-height:1.3}',
    '#cbov-sponsor .cbov-sline{font-size:22px;font-weight:700;color:#ffe9a8;margin-top:10px}',
    /* ---- countdown ---- */
    '#cbov-count{left:50%;top:40px;transform:translate(-50%,-160%);text-align:center;',
    ' background:rgba(4,12,24,.94);border:2px solid rgba(245,185,33,.8);border-radius:18px;',
    ' padding:20px 48px 24px;box-shadow:0 18px 50px rgba(0,0,0,.55);min-width:520px}',
    '#cbov-count.cbov-on{transform:translate(-50%,0)}',
    '#cbov-count .cbov-kmsg{font-size:30px;font-weight:800;letter-spacing:3px;color:#f5b921;',
    ' text-transform:uppercase}',
    '#cbov-count .cbov-ktime{font-size:110px;font-weight:900;color:#fff;line-height:1.05;',
    ' font-variant-numeric:tabular-nums}',
    '#cbov-count.cbov-full{inset:0;left:0;top:0;transform:none;min-width:0;border:0;border-radius:0;',
    ' display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;',
    ' background:linear-gradient(160deg,#0b2447,#071426 60%,#04101f);padding:60px}',
    '#cbov-count.cbov-full .cbov-kmsg{font-size:52px}',
    '#cbov-count.cbov-full .cbov-ktime{font-size:260px}',
    '#cbov-count .cbov-kend{font-size:64px;font-weight:900;color:#f5b921;display:none;line-height:1.15}',
    '#cbov-count.cbov-ended .cbov-ktime{display:none}',
    '#cbov-count.cbov-ended .cbov-kend{display:block}',
    /* ---- weather alert takeover (z below real NWS warning: see header) ---- */
    '#cbov-alert{inset:0;transform:none;display:flex;flex-direction:column;',
    ' background:linear-gradient(165deg,#5c0d08,#2a0503 70%)}',
    '#cbov-alert.cbov-sev-watch{background:linear-gradient(165deg,#6b4a00,#2e2000 70%)}',
    '#cbov-alert.cbov-sev-advisory{background:linear-gradient(165deg,#0b2c52,#06182e 70%)}',
    '#cbov-alert .cbov-ahead{display:flex;align-items:center;gap:26px;padding:44px 60px 10px}',
    '#cbov-alert .cbov-ahead img{width:120px;height:120px;object-fit:contain;border-radius:14px}',
    '#cbov-alert .cbov-abrand{font-size:30px;font-weight:800;letter-spacing:4px;color:#ffe9a8}',
    '#cbov-alert .cbov-asev{font-size:26px;font-weight:800;letter-spacing:3px;color:#fff;',
    ' background:rgba(0,0,0,.45);border:2px solid #f5b921;border-radius:999px;padding:8px 22px;margin-left:auto}',
    '#cbov-alert .cbov-atitle{padding:26px 60px 0;font-size:92px;font-weight:900;line-height:1.04;color:#fff}',
    '#cbov-alert .cbov-abody{padding:26px 60px 0;font-size:40px;line-height:1.4;color:#fde8e8;',
    ' max-width:1500px;overflow-wrap:break-word}',
    '#cbov-alert.cbov-sev-advisory .cbov-abody{color:#dbeafe}',
    '#cbov-alert .cbov-acrawlwrap{margin-top:auto;background:#f5b921;overflow:hidden;white-space:nowrap}',
    '#cbov-alert .cbov-acrawl{display:inline-block;padding:16px 0;font-size:34px;font-weight:900;',
    ' letter-spacing:1px;color:#12233c;animation:cbovcrawl 28s linear infinite}',
    '@keyframes cbovcrawl{from{transform:translateX(0)}to{transform:translateX(-50%)}}'
  ].join('\n');

  function el(tag, cls, parent) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
  }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d || 0); }
  function str(v, max) { return v == null ? '' : String(v).slice(0, max || 400); } /* r5: unbounded text blew the layout */
  function color(v, d) { return /^#[0-9a-f]{6}$/i.test(str(v)) ? v : d; }
  function fmtClock(totalSec) {
    var s = Math.max(0, Math.ceil(totalSec));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    var mm = h > 0 ? (m < 10 ? '0' : '') + m : String(m);
    return (h > 0 ? h + ':' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss;
  }
  function fmtCount(totalSec) {
    var s = Math.max(0, Math.ceil(totalSec));
    if (s < 3600) {
      var m = Math.floor(s / 60), ss = s % 60;
      return (m < 10 ? '0' : '') + m + ':' + (ss < 10 ? '0' : '') + ss;
    }
    return fmtClock(s);
  }

  var root, ui = {}, state = {}, lastJSON = '', suppressed = false;
  var localSponsor = null; /* {key, until} from __sponsorForce fallback */

  function build() {
    var style = el('style'); style.id = 'cbov-style'; style.textContent = CSS;
    document.head.appendChild(style);
    var host = document.getElementById('stagebox') || document.body;
    root = el('div'); root.id = 'cbov-root';
    if (host === document.body) root.className = 'cbov-fixed';
    host.appendChild(root);

    /* scorebug */
    var sc = el('div', 'cbov-card', root); sc.id = 'cbov-score';
    ui.away = team(sc); /* away on top-left convention: away first */
    var mid = el('div', 'cbov-mid', sc);
    ui.period = el('div', 'cbov-period', mid);
    ui.gclock = el('div', 'cbov-gclock', mid);
    ui.home = team(sc);
    ui.score = sc;
    function team(parent) {
      var t = el('div', 'cbov-team', parent);
      return { chip: el('div', 'cbov-chip', t), name: el('div', 'cbov-tname', t),
               score: el('div', 'cbov-tscore', t) };
    }

    /* featured comment */
    var cm = el('div', 'cbov-card', root); cm.id = 'cbov-comment';
    ui.ckick = el('div', 'cbov-ckick', cm);
    ui.cname = el('div', 'cbov-cname', cm);
    ui.cmsg = el('div', 'cbov-cmsg', cm);
    ui.comment = cm;

    /* sponsor card */
    var sp = el('div', 'cbov-card', root); sp.id = 'cbov-sponsor';
    el('div', 'cbov-skick', sp).textContent = 'BROUGHT TO YOU BY';
    ui.simg = el('img', '', sp); ui.simg.alt = '';
    ui.sname = el('div', 'cbov-sname', sp);
    ui.stag = el('div', 'cbov-stag', sp);
    ui.sline = el('div', 'cbov-sline', sp);
    ui.sponsor = sp;

    /* countdown */
    var cd = el('div', 'cbov-card', root); cd.id = 'cbov-count';
    ui.kmsg = el('div', 'cbov-kmsg', cd);
    ui.ktime = el('div', 'cbov-ktime', cd);
    ui.kend = el('div', 'cbov-kend', cd);
    ui.count = cd;

    /* weather alert takeover */
    var al = el('div', 'cbov-card', root); al.id = 'cbov-alert';
    var head = el('div', 'cbov-ahead', al);
    ui.aimg = el('img', '', head); ui.aimg.alt = '';
    var topLogo = document.querySelector('#topbar img.logo');
    if (topLogo && topLogo.src) ui.aimg.src = topLogo.src;
    else ui.aimg.style.display = 'none';
    ui.aimg.onerror = function () { ui.aimg.style.display = 'none'; };
    el('div', 'cbov-abrand', head).textContent = 'STORM VIPER WEATHER';
    ui.asev = el('div', 'cbov-asev', head);
    ui.atitle = el('div', 'cbov-atitle', al);
    ui.abody = el('div', 'cbov-abody', al);
    var cw = el('div', 'cbov-acrawlwrap', al);
    ui.acrawl = el('div', 'cbov-acrawl', cw);
    ui.alert = al;
  }

  function fresh(o, maxAgeH) { /* visible + not auto-expired */
    if (!o || !o.visible) return false;
    var now = Date.now();
    if (o.expiresAt && now >= num(o.expiresAt)) return false;
    if (o.hideSec > 0 && o.shownAt && now >= num(o.shownAt) + num(o.hideSec) * 1000) return false;
    /* r5: a stale control.json must not resurrect a takeover/comment on reload */
    if (maxAgeH && o.shownAt && now - num(o.shownAt) > maxAgeH * 3600e3) return false;
    return true;
  }

  function render() {
    if (!root) return;
    var now = Date.now();
    root.classList.toggle('cbov-suppressed', suppressed);

    /* 1 — scoreboard */
    var sb = state.scoreboard || {};
    var sbOn = fresh(sb);
    ui.score.classList.toggle('cbov-on', sbOn);
    if (sbOn) {
      ui.home.name.textContent = str(sb.homeName, 24) || 'HOME';
      ui.away.name.textContent = str(sb.awayName, 24) || 'AWAY';
      ui.home.score.textContent = String(num(sb.homeScore));
      ui.away.score.textContent = String(num(sb.awayScore));
      ui.home.chip.style.background = color(sb.homeColor, '#f5b921');
      ui.away.chip.style.background = color(sb.awayColor, '#38bdf8');
      ui.period.textContent = str(sb.period, 16);
      ui.period.style.display = sb.period ? '' : 'none';
      var base = num(sb.clockBaseSec), elapsed = sb.clockRunning && sb.clockStartedAt
        ? (now - num(sb.clockStartedAt)) / 1000 : 0;
      var cur = sb.clockDirection === 'up' ? base + elapsed : base - elapsed;
      ui.gclock.textContent = fmtClock(cur);
      ui.gclock.classList.toggle('cbov-zero', cur <= 0 && sb.clockDirection !== 'up');
    }

    /* 2 — weather alert takeover */
    var wa = state.wxAlert || {};
    var waOn = fresh(wa, 2) && !!(wa.headline || wa.text);
    ui.alert.classList.toggle('cbov-on', waOn);
    if (waOn) {
      var sev = ['warning', 'watch', 'advisory'].indexOf(wa.severity) >= 0 ? wa.severity : 'warning';
      ui.alert.className = 'cbov-card cbov-on cbov-sev-' + sev;
      ui.asev.textContent = sev.toUpperCase();
      ui.atitle.textContent = str(wa.headline, 160);
      ui.abody.textContent = str(wa.text, 600);
      var crawl = str(wa.crawl, 240) || str(wa.headline, 160);
      var crawlText = (crawl + '   •   ').repeat(4);
      if (ui.acrawl.textContent !== crawlText) ui.acrawl.textContent = crawlText;
    }

    /* 3 — countdown */
    var cd = state.countdown || {};
    var remain = cd.paused ? num(cd.pausedRemainingSec)
      : (cd.targetAt ? (num(cd.targetAt) - now) / 1000 : 0);
    var ended = !!cd.visible && remain <= 0;
    var cdOn = fresh(cd) && !(ended && cd.endHoldSec > 0 &&
      now >= num(cd.targetAt) + num(cd.endHoldSec) * 1000);
    ui.count.classList.toggle('cbov-on', cdOn);
    ui.count.classList.toggle('cbov-full', cd.mode === 'full');
    ui.count.classList.toggle('cbov-ended', ended);
    if (cdOn) {
      ui.kmsg.textContent = str(cd.message, 80) || 'STARTING SOON';
      ui.ktime.textContent = fmtCount(remain);
      ui.kend.textContent = str(cd.endMessage, 80) || 'WE ARE LIVE';
    }

    /* 4 — featured comment (manual paste only, never auto-pulled) */
    var fc = state.featuredComment || {};
    var fcOn = fresh(fc, 2) && !!(fc.name || fc.message);
    ui.comment.classList.toggle('cbov-on', fcOn);
    if (fcOn) {
      ui.ckick.textContent = (str(fc.source, 40) || 'FEATURED COMMENT').toUpperCase();
      ui.cname.textContent = str(fc.name, 80);
      ui.cmsg.textContent = str(fc.message, 400);
    }

    /* 5 — sponsor card (state, or local __sponsorForce fallback) */
    var card = state.sponsorCard || {};
    var key = null;
    if (fresh(card) && Object.prototype.hasOwnProperty.call(SPONSORS, card.sponsor)) key = card.sponsor;
    else if (localSponsor && now < localSponsor.until) key = localSponsor.key;
    ui.sponsor.classList.toggle('cbov-on', !!key);
    if (key && ui.sponsor.dataset.key !== key) {
      var s = SPONSORS[key];
      ui.sponsor.dataset.key = key;
      var logoSrc = s.logo;
      if (!logoSrc) {
        var tl = document.querySelector('#topbar img.logo');
        logoSrc = tl && tl.src ? tl.src : null;
      }
      ui.simg.alt = s.name;
      ui.simg.onerror = function () { ui.simg.style.display = 'none'; };
      if (logoSrc) { ui.simg.src = logoSrc; ui.simg.style.display = ''; }
      else ui.simg.style.display = 'none';
      ui.sname.textContent = s.name;
      ui.stag.textContent = s.tagline;
      ui.sline.textContent = s.line;
    }
    if (!key) ui.sponsor.dataset.key = '';
  }

  function apply(raw) {
    var st = raw && raw.state && typeof raw.state === 'object' ? raw.state : raw;
    if (!st || typeof st !== 'object') return;
    if (st.overlaysPack && typeof st.overlaysPack === 'object')
      st = Object.assign({}, st, st.overlaysPack);
    var j;
    try { j = JSON.stringify(st); } catch (e) { j = ''; }
    if (j !== lastJSON) { lastJSON = j; state = st; }
    render();
  }

  function poll() {
    if (window.__controlState != null) { apply(window.__controlState); return; }
    fetch('control.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(apply)
      .catch(function () { /* missing control.json = no overlays, normal */ });
  }

  /* Sponsor force/next hook. Integration may set
     window.__sponsorForceHandler = function(name){...} to route this into
     its sponsor rotation; without a handler the card shows locally 20s.
     state.sponsorNext (written by the control panel) is consumed by
     integration's rotation the same way. */
  window.__sponsorForce = function (name) {
    if (!Object.prototype.hasOwnProperty.call(SPONSORS, name)) return false;
    window.__sponsorNext = name;
    try {
      document.dispatchEvent(new CustomEvent('cbov:sponsor-force', { detail: { sponsor: name } }));
    } catch (e) {}
    if (typeof window.__sponsorForceHandler === 'function') {
      window.__sponsorForceHandler(name);
    } else {
      localSponsor = { key: name, until: Date.now() + 20000 };
      render();
    }
    return true;
  };

  window.__overlaysPack = {
    version: 1,
    sponsors: SPONSORS,
    apply: apply,
    render: render,
    setSuppressed: function (v) { suppressed = !!v; render(); },
    getState: function () { return state; }
  };

  function start() {
    build();
    poll();
    setInterval(poll, 10000);          /* state feed */
    setInterval(render, 250);          /* clock/countdown/expiry tick */
    setInterval(function () {          /* pick up __controlState promptly */
      if (window.__controlState != null) apply(window.__controlState);
    }, 1000);
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', start);
  else start();
})();
