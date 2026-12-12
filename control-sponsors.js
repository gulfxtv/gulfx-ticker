/* ============================================================
   Coast Beacon — SPONSORS cue tab (Luke, Dec 12 2026 add-on)
   Lists the sponsors we already have, each with its logo and
   one-tap cueing:
   - Cue to Air (full-screen card): state.graphic full-screen
     (Graphics Studio channel renderer, logo + "Brought to you
     by"), 15s, severe/Congress/slate suppression inherited.
   - Cue as Overlay: state.sponsorCard (overlays pack card, 20s).
   - Next in Rotation: state.sponsorNext (forced next sponsor
     in the rotation pass).
   - Schedule slots: reads state.adSchedule (Ad Schedule tab),
     shows this sponsor's computed Central slots; button jumps
     to the Ad Schedule tab to edit. Airings proof-log via
     channel-proof / channel-ads (Proof tab).
   BLOCKED from Coast Beacon rotation (Luke's channel
   blocklist): Scarlet Pearl Cares + Raising Cane's are listed
   with cue buttons DISABLED and the reason shown. This file
   never writes any state for them — do not air them here.
   ============================================================ */
(function (global) {
  'use strict';
  var SPONSORS = [
    { key: 'greenowl', name: 'Green Owl Services Pest Control', logo: 'sponsor-greenowl.jpg' },
    { key: 'sound228', name: 'The Sound 228', logo: 'sponsor-sound228.jpg' },
    { key: 'burgerbar', name: 'The Burger Bar', logo: 'sponsor-burgerbar.jpg' },
    { key: 'shirtshack', name: 'Shirt Shack', logo: 'sponsor-shirtshack.jpg' },
    { key: 'gulfx', name: 'GulfX TV (house)', logo: 'gfx-logo-gulfx.png' }
  ];
  var BLOCKED = [
    { key: 'scarletpearl', name: 'Scarlet Pearl Cares',
      reason: 'BLOCKED FROM CHANNEL ROTATION — Scarlet Pearl blocklist. Not cued on Coast Beacon.' },
    { key: 'raisingcanes', name: "Raising Cane's",
      reason: "BLOCKED FROM CHANNEL ROTATION — Raising Cane's is off the channel. Not cued on Coast Beacon." }
  ];
  function slotsFor(entry) { /* mirror of channel-ads.js / control-ads.js */
    var hours = (entry.hours || []).map(Number)
      .filter(function (h) { return h >= 0 && h <= 23; })
      .filter(function (h, i, a) { return a.indexOf(h) === i; })
      .sort(function (a, b) { return a - b; });
    var perDay = Math.max(0, Math.min(48, Number(entry.perDay) || 0));
    if (!hours.length || !perDay) return [];
    var slots = [], base = Math.floor(perDay / hours.length), extra = perDay % hours.length;
    hours.forEach(function (h, hi) {
      var n = base + (hi < extra ? 1 : 0);
      for (var i = 0; i < n; i++) slots.push({ hour: h, minute: Math.floor(i * 60 / n) });
    });
    return slots.slice(0, perDay);
  }
  function fmtSlot(s) {
    var h = s.hour % 12 || 12, ap = s.hour < 12 ? 'AM' : 'PM';
    return h + ':' + String(s.minute).padStart(2, '0') + ' ' + ap;
  }
  function start() {
    var doc = global.document;
    if (!doc || !doc.getElementById('dock') || doc.getElementById('tab-sponsors')) return null;
    var tabs = doc.querySelector('#dock .tabs');
    var btn = doc.createElement('button');
    btn.dataset.tab = 'sponsors'; btn.textContent = 'Sponsors';
    btn.onclick = function () { if (typeof global.tab === 'function') global.tab('sponsors'); loadSchedule(); };
    if (tabs) tabs.appendChild(btn);
    var page = doc.createElement('div');
    page.className = 'tabpage'; page.id = 'tab-sponsors';
    page.innerHTML =
      '<h3>Sponsor cueing</h3>' +
      '<p class="note">One tap cues a sponsor. <b>Cue to Air</b> = full-screen card 15s. ' +
      '<b>Cue as Overlay</b> = logo card over the current scene ~20s. <b>Next in Rotation</b> = ' +
      'that sponsor leads the next sponsor pass. Scheduled slots come from the Ad Schedule tab; ' +
      'airings land in the Proof tab. A severe warning / live Congress floor / emergency slate ' +
      'still outranks every cue here.</p>' +
      '<div id="sponsors-list" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;margin-top:14px"></div>' +
      '<p class="note" id="sponsors-msg" style="margin-top:12px"></p>';
    doc.getElementById('dock').appendChild(page);
    var list = page.querySelector('#sponsors-list');
    var msg = page.querySelector('#sponsors-msg');
    function save(patch, label) {
      if (typeof global.__saveControlState === 'function')
        return global.__saveControlState(patch, label);
      msg.textContent = 'Save hook missing — reload the control room.';
      return Promise.resolve(false);
    }
    function cueFull(sp) {
      var now = Date.now();
      save({ graphic: { mode: 'full', kicker: 'BROUGHT TO YOU BY', headline: sp.name,
        subtext: 'Coast Beacon · GulfX TV', bullets: [], bgType: 'preset', preset: 'beacon',
        color1: '#123058', color2: '#06101f', photoUrl: '', photoData: '',
        logo: sp.key, logoCorner: 'tr', textScale: 110, textColor: '#ffffff', align: 'center',
        accentOn: true, accentColor: '#f5b921', footer: 'Coast Beacon · GulfX TV',
        qrOn: false, qrUrl: 'https://gulfxtv.com',
        shownAt: now, durationSec: 15, until: now + 15000 } },
        'sponsor cue full-screen: ' + sp.name)
        .then(function (ok) { msg.textContent = ok
          ? sp.name + ' cued full-screen for 15s (relay instant if set up, else ~30-90s).'
          : 'Cue failed — check token/connection.'; });
    }
    function cueOverlay(sp) {
      save({ sponsorCard: { visible: true, sponsor: sp.key, shownAt: Date.now(), hideSec: 20 } },
        'sponsor cue overlay: ' + sp.name)
        .then(function (ok) { msg.textContent = ok
          ? sp.name + ' overlay card cued (~20s).' : 'Cue failed — check token/connection.'; });
    }
    function cueNext(sp) {
      save({ sponsorNext: sp.key }, 'sponsor next in rotation: ' + sp.name)
        .then(function (ok) { msg.textContent = ok
          ? sp.name + ' will lead the next sponsor rotation pass.'
          : 'Save failed — check token/connection.'; });
    }
    function card(sp, blocked) {
      var d = doc.createElement('div');
      d.style.cssText = 'border:1px solid var(--edge);border-radius:12px;padding:16px;background:var(--panel2)' +
        (blocked ? ';opacity:.75;border-color:#7a2a2a' : '');
      var logoHtml = sp.logo
        ? '<div style="background:#fff;border-radius:10px;padding:10px;display:flex;align-items:center;justify-content:center;min-height:110px">' +
          '<img alt="" style="max-width:100%;max-height:120px;object-fit:contain"></div>'
        : '<div style="background:#0a101a;border:1px dashed #7a2a2a;border-radius:10px;padding:10px;display:flex;align-items:center;justify-content:center;min-height:110px;text-align:center">' +
          '<b style="letter-spacing:1px"></b></div>';
      d.innerHTML = logoHtml +
        '<div style="font-weight:900;font-size:17px;margin-top:12px"></div>' +
        (blocked
          ? '<p class="note" style="color:#ff8a8a;font-weight:700;margin-top:6px"></p>'
          : '<p class="note sched" style="margin-top:6px">Schedule: loading…</p>') +
        '<div class="row" style="margin-top:12px;flex-wrap:wrap">' +
        '<button class="big" data-act="full">Cue to Air</button>' +
        '<button data-act="overlay">Cue as Overlay</button></div>' +
        '<div class="row" style="margin-top:10px;flex-wrap:wrap">' +
        '<button data-act="next">Next in Rotation</button>' +
        '<button data-act="schedule">Schedule Slots</button></div>';
      if (sp.logo) { var img = d.querySelector('img'); img.src = sp.logo; img.alt = sp.name + ' logo'; }
      else d.querySelector('b').textContent = sp.name.toUpperCase();
      d.children[1].textContent = sp.name;
      if (blocked) d.querySelector('p.note').textContent = sp.reason;
      d.querySelectorAll('button').forEach(function (b) {
        if (blocked) {
          b.disabled = true;
          b.title = sp.reason;
          b.style.opacity = '.45'; b.style.cursor = 'not-allowed';
          return;
        }
        b.onclick = function () {
          var act = b.dataset.act;
          if (act === 'full') cueFull(sp);
          else if (act === 'overlay') cueOverlay(sp);
          else if (act === 'next') cueNext(sp);
          else if (act === 'schedule' && typeof global.tab === 'function') global.tab('ads');
        };
      });
      d.dataset.sponsor = sp.key;
      return d;
    }
    SPONSORS.forEach(function (sp) { list.appendChild(card(sp, false)); });
    BLOCKED.forEach(function (sp) { list.appendChild(card(sp, true)); });
    function loadSchedule() {
      fetch('control.json?t=' + Date.now(), { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var sched = (j && j.state && Array.isArray(j.state.adSchedule)) ? j.state.adSchedule : [];
          SPONSORS.forEach(function (sp) {
            var el = list.querySelector('[data-sponsor="' + sp.key + '"] .sched');
            if (!el) return;
            var mine = sched.filter(function (e) { return e && e.sponsor === sp.key && e.enabled !== false; });
            if (!mine.length) { el.textContent = 'Schedule: no slots — add in Ad Schedule tab.'; return; }
            var txt = mine.map(function (e) {
              return slotsFor(e).map(fmtSlot).join(', ') + ' CT (' + (e.durationSec || 15) + 's)';
            }).join(' · ');
            el.textContent = 'Schedule: ' + txt;
          });
        })
        .catch(function () {
          list.querySelectorAll('.sched').forEach(function (el) {
            el.textContent = 'Schedule: could not load control.json.';
          });
        });
    }
    loadSchedule();
    global.__sponsorsTab = { sponsors: SPONSORS, blocked: BLOCKED, loadSchedule: loadSchedule };
    return global.__sponsorsTab;
  }
  if (global.document) {
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
