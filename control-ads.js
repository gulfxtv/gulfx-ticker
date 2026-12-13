/* ============================================================
   Coast Beacon — AD SCHEDULING (module 15, control UI)
   Snippet only: does NOT edit control.html. Auto-starts,
   adds an "Ad Schedule" tab. Saves state.adSchedule via
   __saveControlState (merges; other keys untouched).
   Executor: channel-ads.js. Entry shape:
     {id,sponsor,hours:[6,12,18],perDay:3,durationSec:15,enabled}
   Hours are America/Chicago. Computed slots are shown per
   entry so perDay/hours surprises are visible before saving.
   ============================================================ */
(function (global) {
  'use strict';
  var SPONSORS = [['greenowl', 'Green Owl Services Pest Control'],
    ['sound228', 'The Sound 228'], ['burgerbar', 'The Burger Bar'],
    ['shirtshack', 'Shirt Shack'], ['gulfx', 'GulfX TV (house)']];
  function slotsFor(entry) { /* mirror of channel-ads.js */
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
  /* r5 sponsor compliance: blocked names can never be scheduled,
     incl. via Custom name or a stale/hand-edited control.json entry */
  function blockedSponsor(s) {
    var n = String(s || '').toLowerCase().replace(/[^a-z]/g, '');
    return n.indexOf('scarletpearl') >= 0 || n.indexOf('raisingcane') >= 0;
  }
  function start(opts) {
    opts = opts || {};
    if (global.__adScheduleUI && !opts.force) return global.__adScheduleUI;
    var doc = global.document;
    if (!doc || !doc.getElementById('dock')) return null;
    var entries = [], dirty = false; /* unsaved edits must survive tab clicks / late load */
    var tabs = doc.querySelector('#dock .tabs');
    var btn = doc.createElement('button');
    btn.dataset.tab = 'ads'; btn.textContent = 'Ad Schedule';
    btn.onclick = function () { if (typeof global.tab === 'function') global.tab('ads'); load(); };
    if (tabs) tabs.appendChild(btn);
    var page = doc.createElement('div');
    page.className = 'tabpage'; page.id = 'tab-ads';
    page.innerHTML =
      '<h3>Scheduled sponsor cards</h3>' +
      '<p class="note">Each entry airs a "brought to you by" card over the rotation at its computed ' +
      'Central times (5-min grace, skipped if severe weather / Congress lock / guest is on — never burst-caught-up). ' +
      'Airings are proof-logged on the channel. This does not replace the sponsor-scene pass.</p>' +
      '<div id="ads-list" style="margin-top:14px"></div>' +
      '<h3>Add / edit</h3>' +
      '<div class="row"><div><label>Sponsor</label><select id="ads-sponsor">' +
      SPONSORS.map(function (s) { return '<option value="' + s[0] + '">' + s[1] + '</option>'; }).join('') +
      '<option value="__custom">Custom name…</option></select></div>' +
      '<div><label>Custom name (if picked)</label><input id="ads-custom" placeholder="Bayou Bait &amp; Tackle"></div></div>' +
      '<div class="row"><div><label>Hours (Central, comma list 0–23)</label><input id="ads-hours" value="6,12,18"></div>' +
      '<div><label>Airings per day</label><input id="ads-perday" type="number" min="1" max="48" value="3"></div>' +
      '<div><label>Card seconds</label><input id="ads-dur" type="number" min="5" max="60" value="15"></div></div>' +
      '<label class="chk"><input type="checkbox" id="ads-enabled" checked> Enabled</label>' +
      '<p class="note" id="ads-preview"></p>' +
      '<div class="row" style="margin-top:12px"><button class="big" id="ads-add">Add to schedule</button>' +
      '<button class="big" id="ads-save">Save schedule to channel</button></div>' +
      '<p class="note" id="ads-msg" style="margin-top:8px"></p>';
    doc.getElementById('dock').appendChild(page);
    var $ = function (id) { return doc.getElementById(id); };
    function nameOf(s) {
      var f = SPONSORS.filter(function (x) { return x[0] === s; })[0];
      return f ? f[1] : s;
    }
    function draft() {
      var sponsor = $('ads-sponsor').value === '__custom'
        ? $('ads-custom').value.trim() : $('ads-sponsor').value;
      return { id: 'ad' + Date.now().toString(36),
        sponsor: String(sponsor).slice(0, 80),
        hours: $('ads-hours').value.split(/[,\s]+/)
          .filter(function (s) { return /^\d{1,2}$/.test(s); })
          .map(Number)
          .filter(function (h) { return h >= 0 && h <= 23; })
          .filter(function (h, i, a) { return a.indexOf(h) === i; }),
        perDay: Math.max(1, Math.min(48, Math.round(Number($('ads-perday').value)) || 1)),
        durationSec: Math.max(5, Math.min(60, Number($('ads-dur').value) || 15)),
        enabled: $('ads-enabled').checked };
    }
    function preview() {
      var d = draft(), slots = slotsFor(d);
      $('ads-preview').textContent = slots.length
        ? 'Will air at (Central): ' + slots.map(fmtSlot).join(', ') + ' — ' +
          slots.length + '×/day, ' + d.durationSec + 's each.'
        : 'No valid slots — check hours / per-day.';
    }
    ['ads-sponsor', 'ads-custom', 'ads-hours', 'ads-perday', 'ads-dur'].forEach(function (id) {
      $(id).addEventListener('input', preview); $(id).addEventListener('change', preview);
    });
    function render() {
      var box = $('ads-list');
      if (!entries.length) {
        box.innerHTML = '<p class="note">No scheduled ads yet. Add one below, then Save.</p>';
        return;
      }
      box.innerHTML = '';
      entries.forEach(function (e, i) {
        var row = doc.createElement('div');
        row.className = 'srcrow';
        var slots = slotsFor(e).map(fmtSlot).join(', ');
        row.innerHTML = '<b></b><span class="note"></span>' +
          '<button data-act="toggle"></button><button data-act="del">Delete</button>';
        row.querySelector('b').textContent = nameOf(e.sponsor) + (e.enabled === false ? ' (off)' : '');
        row.querySelector('span').textContent = slots + ' CT · ' + e.durationSec + 's';
        var t = row.querySelector('[data-act=toggle]');
        t.textContent = e.enabled === false ? 'Enable' : 'Disable';
        t.onclick = function () { e.enabled = e.enabled === false; dirty = true; render(); };
        row.querySelector('[data-act=del]').onclick = function () {
          entries.splice(i, 1); dirty = true; render();
        };
        box.appendChild(row);
      });
    }
    function load() {
      fetch('control.json?t=' + Date.now(), { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var st = (j && j.state) || {};
          if (Array.isArray(st.adSchedule) && !dirty) {
            entries = st.adSchedule.filter(function (e) { return e && !blockedSponsor(e.sponsor); });
            render(); }
        }).catch(function () {});
    }
    $('ads-add').onclick = function () {
      var d = draft();
      if (!d.sponsor) { $('ads-msg').textContent = 'Pick a sponsor or type a custom name.'; return; }
      if (blockedSponsor(d.sponsor)) {
        $('ads-msg').textContent = 'BLOCKED FROM CHANNEL ROTATION — that sponsor cannot be scheduled on Coast Beacon.';
        return; }
      if (!slotsFor(d).length) { $('ads-msg').textContent = 'No valid slots — check hours.'; return; }
      entries.push(d); dirty = true; render();
      $('ads-msg').textContent = 'Added. Hit "Save schedule to channel" to make it live.';
    };
    $('ads-save').onclick = function () {
      if (typeof global.__saveControlState !== 'function') {
        $('ads-msg').textContent = 'Save unavailable (control state writer missing).'; return;
      }
      entries = entries.filter(function (e) { return e && !blockedSponsor(e.sponsor); }); render();
      global.__saveControlState({ adSchedule: entries }, 'ad schedule')
        .then(function (ok) {
          if (ok) dirty = false;
          $('ads-msg').textContent = ok
            ? 'Saved — channel picks it up in about 1–2 seconds via relay.'
            : 'Save failed — see Settings → Connect.';
        }).catch(function () { $('ads-msg').textContent = 'Save failed.'; });
    };
    preview(); render(); load();
    var api = { entries: function () { return entries; }, slotsFor: slotsFor, blockedSponsor: blockedSponsor };
    global.__adScheduleUI = api;
    return api;
  }
  var api = { start: start, slotsFor: slotsFor, blockedSponsor: blockedSponsor };
  global.CoastBeaconAdsUI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global.document) {
    /* scripts sit at end of <body>: dock/body already parsed, start now;
       if loaded in <head>, start() returns null and we retry on DCL */
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
