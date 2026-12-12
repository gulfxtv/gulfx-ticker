/* =====================================================================
   COAST BEACON CONTROL ROOM — SHIP TRAFFIC TAB
   Luke, Dec 12 2026: ship traffic options + scene cue.

   Load in control.html AFTER the main script:
     <script src="control-ships.js"></script>
   Adds a "Ships" tab to the dock (button + page, existing tab()
   switcher). No dock = mounts into #ships-slot or end of <body>,
   so it also renders standalone.

   CUE MECHANISM (existing, unchanged): the Cue button calls
   control.html's own sendCmd({type:'cut', scene:'scene-ships'},
   'take to Ship Traffic'), which writes control.json `command`
   via writeControl(); the channel's ctlPoll picks it up and
   showScene('scene-ships') cuts to it (~30-90s landing, same as
   every TAKE). Resume uses sendCmd({type:'resume'}, ...).
   If sendCmd is missing (standalone), it falls back to
   writeControl() directly; with neither, it says so and sends
   nothing. NOTE: the cue only lands once the coordinator has
   added 'scene-ships' to the channel rotation array and loaded
   channel-ships.js — until then the channel has no such scene.

   STATUS, HONEST: what airs today is 2025 HISTORICAL density
   (NOAA Marine Cadastre AIS transit counts, CC0) — real lanes,
   not live ships. Live traffic needs one of the two paid /
   hardware options below; neither is bought or built yet.
   Prices verified Dec 12, 2026 (sources in the tab).
   ===================================================================== */
(function () {
  'use strict';
  if (window.__shipsTab) return;

  var page, msgEl;
  function setMsg(m) { if (msgEl) msgEl.textContent = m; }

  function cue() {
    if (typeof window.sendCmd === 'function') {
      window.sendCmd({ type: 'cut', scene: 'scene-ships' }, 'take to Ship Traffic');
      setMsg('Cue sent through the normal TAKE path — lands on air in about 30–90s (needs scene-ships integrated on the channel).');
    } else if (typeof window.writeControl === 'function') {
      window.writeControl(function (d) {
        d.command = { type: 'cut', scene: 'scene-ships', id: Date.now(), at: Math.floor(Date.now() / 1000) };
      }, 'take to Ship Traffic');
      setMsg('Cue written to control.json directly — lands in about 30–90s.');
    } else {
      setMsg('No sendCmd/writeControl on this page (standalone preview) — nothing was sent. Open the real control room to cue.');
    }
  }
  function resume() {
    if (typeof window.sendCmd === 'function') {
      window.sendCmd({ type: 'resume' }, 'resume rotation');
      setMsg('Resume sent — rotation picks back up after the usual lag.');
    } else {
      setMsg('No sendCmd on this page — nothing was sent.');
    }
  }

  function build() {
    page = document.createElement('div');
    page.className = 'tabpage';
    page.id = 'tab-ships';
    page.innerHTML =
      '<h3>Ship traffic</h3>' +
      '<p class="note"><b>On air now (once integrated): 2025 historical density, not live ships.</b> ' +
      'The scene shows NOAA / BOEM Marine Cadastre &ldquo;AIS Vessel Transit Counts 2025&rdquo; &mdash; ' +
      'a full year of U.S. Coast Guard AIS transits per 100 m cell across Gulfport / Biloxi / ' +
      'Pascagoula / Mobile. License CC0 1.0 (public domain, commercial use OK), fetched free with ' +
      'no signup Dec 12, 2026. The scene is labeled &ldquo;2025 AIS HISTORY &mdash; NOT LIVE ' +
      'TRAFFIC&rdquo; on screen. Provenance: <code>ship-density-attribution.txt</code>. ' +
      'Global Fishing Watch was checked and rejected: CC BY-NC, non-commercial only.</p>' +
      '<div class="row" style="display:flex;gap:10px;flex-wrap:wrap;margin:14px 0">' +
      '<button class="big" id="ships-cue">&#9654; Cue Ship Traffic scene</button>' +
      '<button id="ships-resume">Resume rotation</button></div>' +
      '<p class="note" id="ships-msg"></p>' +

      '<h3>Option 1 &mdash; Historical density (current, $0)</h3>' +
      '<p class="note">Already built: <code>channel-ships.js</code> + <code>ship-density.png</code>. ' +
      'Real shipping lanes, zero cost, zero upkeep; refresh once a year when NOAA publishes the ' +
      'next transit-count year. Limit: it never shows a ship that is out there right now.</p>' +

      '<h3>Option 2 &mdash; Live AIS feed, $49/mo (Open Waters)</h3>' +
      '<p class="note">Verified Dec 12, 2026 at openwaters.io/ais: &ldquo;Self-serve commercial ' +
      'plans start at $49 per month&rdquo;; personal use is free, and qualifying receiver ' +
      'contributors can use the service commercially within contributor limits. Paid plans ' +
      'include commercial access; attribution is per-source (carry the source credit on air). ' +
      'Live positions over WebSocket/SSE, no hardware. Not purchased &mdash; Luke&rsquo;s call. ' +
      '(aisstream.io is free but has no published commercial terms and a history of silent ' +
      'outages; VesselFinder API credits start at &euro;175 prepaid. Open Waters is the clean ' +
      '$49/mo commercial route.)</p>' +

      '<h3>Option 3 &mdash; Own AIS receiver (~$100&ndash;250, one time)</h3>' +
      '<p class="note">AIS is unencrypted VHF at 161.975 / 162.025 MHz; anyone can receive it. ' +
      'Typical station (AIS-catcher docs, Nov 2026 prices): RTL-SDR Blog V3/V4 dongle $35&ndash;40 ' +
      '(or dAISy-catcher dedicated receiver $149), marine VHF antenna tuned near 162 MHz ' +
      '$25&ndash;80, low-loss coax $10&ndash;40, Raspberry Pi 4 from $35, free AIS-catcher software. ' +
      'Realistic total ~$100&ndash;150 with the dongle, ~$250 with the dAISy. <b>Limit: VHF is ' +
      'line-of-sight</b> &mdash; antenna height and a clear shot at the water decide range ' +
      '(typically tens of miles), so it wants a coast-side mounting spot, not an inland roof. ' +
      'Bonus: feeding the receiver to Open Waters / AISHub can earn contributor access to the ' +
      'wider network (Option 2 without the monthly bill, within their limits).</p>' +

      '<h3>Recommendation</h3>' +
      '<p class="note">Air the historical scene now. If live ships earn a slot, try the receiver ' +
      'first (one-time cost, feeds contributor access); fall back to the $49/mo Open Waters plan ' +
      'if coverage from shore disappoints.</p>';
    msgEl = page.querySelector('#ships-msg');
    page.querySelector('#ships-cue').onclick = cue;
    page.querySelector('#ships-resume').onclick = resume;

    var tabs = document.querySelector('#dock .tabs');
    var dock = document.getElementById('dock');
    if (tabs && dock) {
      var btn = document.createElement('button');
      btn.textContent = 'Ships';
      btn.dataset.tab = 'ships';
      btn.onclick = function () { if (typeof window.tab === 'function') window.tab('ships'); };
      tabs.appendChild(btn);
      dock.appendChild(page);
    } else {
      var slot = document.getElementById('ships-slot') || document.body;
      page.classList.add('on');
      page.style.display = 'block';
      slot.appendChild(page);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();

  window.__shipsTab = { cue: cue, resume: resume };
})();
