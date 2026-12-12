/* =====================================================================
   COAST BEACON — SHIP TRAFFIC (channel side)
   Luke, Dec 12 2026: "add em" — ship traffic, honest build.

   WHAT THIS IS: real HISTORICAL vessel density, not live ships.
   ship-density.png is NOAA / BOEM Marine Cadastre "AIS Vessel
   Transit Counts 2025" (U.S. Coast Guard Nationwide AIS, annual
   transits per 100 m cell), CC0 1.0 public domain, fetched keyless
   Dec 12, 2026. Full provenance: ship-density-attribution.txt.
   The scene is labeled "2025 AIS HISTORY — NOT LIVE TRAFFIC" on
   screen at all times. No fake ship icons, no invented density.
   (Global Fishing Watch was checked and rejected: CC BY-NC,
   non-commercial only.)

   Self-contained: load AFTER the channel template's main script:
     <script src="channel-ships.js"></script>
   It creates #scene-ships inside #stage if the template does not
   already have one, and re-runs its entrance animation whenever
   the scene gets the .on class (MutationObserver), so no
   showScene() hook is required.

   COORDINATOR INTEGRATION (template.html / storm-viper-24cast.html):
     1. <script src="channel-ships.js"></script> after main script
        (ship-density.png must sit beside the page).
     2. Add 'scene-ships' to the `scenes` rotation array, e.g.
        right after 'scene-flightwall'.
     3. Add 'scene-ships':13 to SCENE_HOLD.
     showScene() already toggles every id in `scenes`, so steps
     1-3 are the whole job. Rotation inclusion is the
     coordinator's call — the data is verified real (see above).
   ===================================================================== */
(function () {
  'use strict';
  if (window.__shipsScene) return;

  /* Port label positions: % of ship-density.png, Web-Mercator
     projection of the export bbox -89.75,29.82,-87.85,30.78.
     Gulfport 30.367,-89.093 / Biloxi 30.396,-88.885 /
     Pascagoula 30.355,-88.556 / Mobile 30.672,-88.039. */
  var PORTS = [
    { name: 'GULFPORT', x: 34.6, y: 43.1, dx: -8, dy: -46, align: 'right' },
    { name: 'BILOXI', x: 45.5, y: 40.1, dx: 10, dy: -46, align: 'left' },
    { name: 'PASCAGOULA', x: 62.8, y: 44.4, dx: 10, dy: -46, align: 'left' },
    { name: 'MOBILE', x: 90.1, y: 11.3, dx: -10, dy: 14, align: 'right' }
  ];
  /* Official Marine Cadastre legend classes + swatch colors,
     read from the service /legend endpoint Dec 12, 2026. */
  var LEGEND = [
    ['1–25', 'rgb(40,146,198)'], ['26–50', 'rgb(109,168,179)'],
    ['51–75', 'rgb(160,194,155)'], ['76–100', 'rgb(206,222,129)'],
    ['101–250', 'rgb(250,250,100)'], ['251–500', 'rgb(252,196,76)'],
    ['501–750', 'rgb(250,141,52)'], ['751–1,500', 'rgb(242,89,34)'],
    ['1,501+', 'rgb(232,16,20)']
  ];
  /* Verified facts only (sources in ship-density-attribution.txt
     companion research, Dec 12, 2026):
     Gulfport — USACE Mobile District Gulfport Harbor study.
     Biloxi — City of Biloxi TIF plan (12-ft channel).
     Pascagoula — Jackson County (42 ft, 14 mi, 26M+ tons).
     Mobile — Alabama Port Authority (50 ft reached Oct 3, 2025). */
  var CARDS = [
    { name: 'PORT OF GULFPORT', fact: 'Mississippi\u2019s state-owned deepwater port. 36-ft Sound Channel, 38-ft Bar Channel past Ship Island.' },
    { name: 'BILOXI', fact: '12-ft channel for commercial fishing and recreational boats \u2014 not a deep-draft ship port.' },
    { name: 'PORT OF PASCAGOULA', fact: '42-ft ship channel, 14-mile transit to the Bayou Casotte and Pascagoula River harbors. 26M+ tons a year.' },
    { name: 'PORT OF MOBILE', fact: '50-ft channel reached October 2025 \u2014 the deepest container port on the U.S. Gulf, with a 3-mile passing lane.' }
  ];

  var css = '' +
    '#scene-ships{background:radial-gradient(1000px 600px at 30% -10%,rgba(56,189,248,.12),transparent 55%),linear-gradient(165deg,#0a1e38,#04101f 78%)}' +
    '#scene-ships .shiphonest{position:absolute;right:28px;top:24px;z-index:6;background:#f5b921;color:#0a1c33;' +
    'font-size:23px;font-weight:900;letter-spacing:2px;padding:10px 20px;border-radius:8px}' +
    '#shipwrap{position:absolute;left:36px;right:36px;top:100px;bottom:36px;display:flex;gap:24px}' +
    '#shipmapcol{flex:none;width:63%;display:flex;flex-direction:column}' +
    '#shipmap{position:relative;width:100%;aspect-ratio:1218/712;border:1px solid rgba(159,194,232,.35);border-radius:14px;overflow:hidden;background:#04101f}' +
    '#shipmap img{position:absolute;inset:0;width:100%;height:100%;display:block}' +
    '#shipmap .port{position:absolute;z-index:3;transform:translate(-50%,-50%)}' +
    '#shipmap .port i{display:block;width:14px;height:14px;border-radius:50%;background:#fff;border:3px solid #f5b921;box-shadow:0 0 10px rgba(0,0,0,.8)}' +
    '#shipmap .port b{position:absolute;white-space:nowrap;font-size:25px;font-weight:900;letter-spacing:2px;color:#fff;text-shadow:0 2px 8px #000,0 0 18px rgba(0,0,0,.9)}' +
    '#shipmap .water{position:absolute;z-index:2;font-size:22px;font-weight:800;letter-spacing:5px;color:rgba(207,226,245,.55)}' +
    '#shiplegend{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:14px;font-size:16px;color:#cfe2f5}' +
    '#shiplegend .lg{display:flex;align-items:center;gap:6px;white-space:nowrap}' +
    '#shiplegend .sw{width:26px;height:16px;border-radius:3px;display:inline-block}' +
    '#shipcards{flex:1;display:flex;flex-direction:column;gap:16px;min-width:0}' +
    '#shipcards .shipcard{background:rgba(255,255,255,.05);border:1px solid rgba(159,194,232,.25);border-left:8px solid #38bdf8;border-radius:14px;padding:20px 26px}' +
    '#shipcards .shipcard:nth-child(2){border-left-color:#4ade80}' +
    '#shipcards .shipcard:nth-child(3){border-left-color:#f5b921}' +
    '#shipcards .shipcard:nth-child(4){border-left-color:#f472b6}' +
    '#shipcards h3{font-size:29px;font-weight:900;letter-spacing:1px;color:#fff;margin:0 0 6px}' +
    '#shipcards p{font-size:24px;line-height:1.35;color:#dbe7f5;margin:0}' +
    '#shipfoot{margin-top:auto;font-size:19px;line-height:1.4;color:#8fb8e8}' +
    '#scene-ships.play .shipcard{animation:fcrise .55s cubic-bezier(.2,.8,.3,1) both;animation-delay:calc(var(--i)*120ms)}' +
    '#scene-ships.play #shipmap{animation:fcrise .55s cubic-bezier(.2,.8,.3,1) both}';
  var style = document.createElement('style');
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function render(scene) {
    var ports = PORTS.map(function (p) {
      var labelStyle = p.align === 'right'
        ? 'right:' + (-p.dx) + 'px;top:' + p.dy + 'px;text-align:right'
        : 'left:' + p.dx + 'px;top:' + p.dy + 'px';
      return '<div class="port" style="left:' + p.x + '%;top:' + p.y + '%"><i></i>' +
        '<b style="' + labelStyle + '">' + esc(p.name) + '</b></div>';
    }).join('');
    var legend = LEGEND.map(function (l) {
      return '<span class="lg"><span class="sw" style="background:' + l[1] + '"></span>' + esc(l[0]) + '</span>';
    }).join('');
    var cards = CARDS.map(function (c, i) {
      return '<div class="shipcard" style="--i:' + i + '"><h3>' + esc(c.name) + '</h3><p>' + esc(c.fact) + '</p></div>';
    }).join('');
    scene.innerHTML =
      '<div class="tag">SHIP TRAFFIC <b>&bull; WHERE THE SHIPS RUN</b></div>' +
      '<div class="shiphonest">2025 AIS HISTORY &mdash; NOT LIVE TRAFFIC</div>' +
      '<div id="shipwrap">' +
        '<div id="shipmapcol">' +
          '<div id="shipmap"><img src="ship-density.png" alt="2025 vessel transit density, Mississippi Gulf Coast">' +
            '<div class="water" style="left:38px;bottom:26px">MISSISSIPPI SOUND</div>' +
            '<div class="water" style="right:38px;bottom:26px">GULF OF MEXICO</div>' + ports +
          '</div>' +
          '<div id="shiplegend"><b>TRANSITS / 100M CELL, 2025:</b>' + legend + '</div>' +
        '</div>' +
        '<div id="shipcards">' + cards +
          '<div id="shipfoot">Every bright line is a real shipping lane: a full year of vessel ' +
          'transits counted from Coast Guard AIS broadcasts. Vessel transit counts 2025: ' +
          'NOAA / BOEM Marine Cadastre, U.S. Coast Guard AIS data (CC0). Historical &mdash; ' +
          'not live traffic. Not for navigation.</div>' +
        '</div>' +
      '</div>';
  }

  function enter() {
    var scene = document.getElementById('scene-ships');
    if (!scene) return;
    scene.classList.remove('play');
    void scene.offsetWidth;
    scene.classList.add('play');
  }

  function mount() {
    var scene = document.getElementById('scene-ships');
    if (!scene) {
      scene = document.createElement('div');
      scene.className = 'scene';
      scene.id = 'scene-ships';
      var host = document.getElementById('stage') || document.body;
      host.appendChild(scene);
    }
    if (!scene.querySelector('#shipwrap')) render(scene);
    if (typeof MutationObserver !== 'undefined' && !scene.__shipsWatched) {
      scene.__shipsWatched = true;
      var wasOn = scene.classList.contains('on');
      new MutationObserver(function () {
        var on = scene.classList.contains('on');
        if (on && !wasOn) enter();
        wasOn = on;
      }).observe(scene, { attributes: true, attributeFilter: ['class'] });
    }
    if (/[?&]preview=scene-ships/.test(location.search)) {
      scene.classList.add('on');
      enter();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();

  window.__shipsScene = { enter: enter, mount: mount };
})();
