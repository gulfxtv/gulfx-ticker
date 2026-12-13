/* ============================================================
   Coast Beacon — AD SCHEDULING executor (module 15, channel)
   Luke, Dec 12 2026. Snippet only: does NOT edit template.html.
   Integration (channel, end of <body>):
     <script src="channel-ads.js"></script>
   Reads state.adSchedule from window.__controlState (already
   polled by the template). Schedule shape (control-ads.js):
     [{id, sponsor, hours:[6,12,18], perDay:3,
       durationSec:15, enabled:true}]
   sponsor = key (greenowl|sound228|burgerbar|shirtshack|gulfx)
   or a free-text display name.

   Slot math (deterministic, America/Chicago): perDay airings
   spread across the listed hours as evenly as possible —
   perDay 3 / hours [6,12,18] => 06:00, 12:00, 18:00;
   perDay 6 / same hours => :00 and :30 in each hour;
   perDay 2 / hours [6,12,18] => 06:00, 12:00 (first hours win,
   the UI shows the computed slots so there are no surprises).
   A slot airs if now is within [slot, slot+5min] and it hasn't
   aired today (localStorage cb_ad_aired). Older missed slots
   are skipped, never burst-caught-up. Max 1 ad per tick,
   10-min cooldown between scheduled ads. Blocked (deferred
   within the 5-min grace, then skipped) while: severe alert
   scene on, window.__rundownLocked() truthy, guest camera
   visible, preview/iframe. Rotation underneath is NOT cut —
   the card overlays it, like the existing sponsor card.

   Proof-log compatible: on air, dispatches CustomEvent
   'cb-ad-aired' and, if window.__relayPublish exists, publishes
   {id,ts,sponsor,type:'ad-schedule',durationSec} — same entry
   shape as channel-proof.js. Also keeps a local ring log
   cb_ad_log_v1 (200) readable via __adSchedule.log().
   ============================================================ */
(function (global) {
  'use strict';
  var NAMES = { greenowl: 'Green Owl Services Pest Control', sound228: 'The Sound 228',
    burgerbar: 'The Burger Bar', shirtshack: 'Shirt Shack', gulfx: 'GulfX TV' };
  function sponsorName(s) { return NAMES[s] || String(s || 'Sponsor').slice(0, 80); }
  /* pure: [{hour,minute}] slots for one schedule entry */
  function slotsFor(entry) {
    var hours = (entry.hours || []).map(Number)
      .filter(function (h) { return h >= 0 && h <= 23; })
      .filter(function (h, i, a) { return a.indexOf(h) === i; })
      .sort(function (a, b) { return a - b; });
    var perDay = Math.max(0, Math.min(48, Number(entry.perDay) || 0));
    if (!hours.length || !perDay) return [];
    var slots = [], base = Math.floor(perDay / hours.length),
        extra = perDay % hours.length;
    hours.forEach(function (h, hi) {
      var n = base + (hi < extra ? 1 : 0);
      for (var i = 0; i < n; i++)
        slots.push({ hour: h, minute: Math.floor(i * 60 / n) });
    });
    return slots.slice(0, perDay);
  }
  /* pure: Chicago wall-clock parts for a Date */
  function chicagoParts(d) {
    try {
      var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
      var o = {}; p.forEach(function (x) { o[x.type] = x.value; });
      return { day: o.year + '-' + o.month + '-' + o.day,
               hour: Number(o.hour), minute: Number(o.minute) };
    } catch (e) {
      return { day: d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(),
               hour: d.getHours(), minute: d.getMinutes() };
    }
  }
  /* pure: which slot (if any) is due. aired = {slotKey:1} for today */
  function dueSlot(entry, parts, aired, graceMin) {
    graceMin = graceMin == null ? 5 : graceMin;
    var nowMin = parts.hour * 60 + parts.minute, due = null;
    slotsFor(entry).forEach(function (s) {
      var slotMin = s.hour * 60 + s.minute;
      var key = entry.id + '@' + s.hour + ':' + String(s.minute).padStart(2, '0');
      if (nowMin >= slotMin && nowMin <= slotMin + graceMin && !aired[key])
        due = { key: key, hour: s.hour, minute: s.minute };
    });
    return due;
  }

  function start(opts) {
    opts = opts || {};
    var doc = global.document;
    if (!doc) return null;
    var qs = ''; try { qs = global.location.search || ''; } catch (e) {}
    var framed = false; try { framed = global.top !== global.self; } catch (e) { framed = true; }
    if ((/[?&]preview=/.test(qs) || (framed && !/[?&]backup=/.test(qs))) && !opts.force) /* backup.html OBS iframe IS program */
      return { disabled: 'preview-or-iframe' };
    var lastAdAt = 0, showing = false;

    function airedToday(day) {
      try {
        var r = JSON.parse(global.localStorage.getItem('cb_ad_aired') || '{}');
        return r.day === day ? (r.keys || {}) : {};
      } catch (e) { return {}; }
    }
    function markAired(day, key) {
      var keys = airedToday(day); keys[key] = 1;
      try { global.localStorage.setItem('cb_ad_aired',
        JSON.stringify({ day: day, keys: keys })); } catch (e) {}
    }
    function blocked() {
      var alert = doc.getElementById('scene-alert');
      if (alert && alert.classList.contains('on')) return 'severe';
      try { if (typeof global.__rundownLocked === 'function' && global.__rundownLocked()) return 'locked'; } catch (e) {}
      var cam = doc.getElementById('cb-camera');
      if (cam && cam.style.display !== 'none' && cam.getAttribute('src')) return 'guest';
      return null;
    }
    function airCard(entry, slot) {
      var name = sponsorName(entry.sponsor);
      var dur = Math.max(5, Math.min(60, Number(entry.durationSec) || 15));
      var el = doc.getElementById('cb-ad-card');
      if (!el) {
        el = doc.createElement('div'); el.id = 'cb-ad-card';
        el.style.cssText = 'position:fixed;right:26px;bottom:26px;z-index:9999;display:none;' +
          'background:rgba(4,12,24,.94);border:2px solid #f5b921;border-radius:14px;' +
          'padding:18px 24px;color:#eef2f7;font-family:system-ui,Arial,sans-serif;text-align:center;max-width:420px';
        doc.body.appendChild(el);
      }
      el.innerHTML = '<div style="font-size:13px;letter-spacing:2px;color:#93a5ba">COAST BEACON IS BROUGHT TO YOU BY</div>' +
        '<div style="font-size:30px;font-weight:900;margin-top:6px"></div>';
      el.children[1].textContent = name;
      el.style.display = 'block'; showing = true; lastAdAt = Date.now();
      setTimeout(function () { el.style.display = 'none'; showing = false; }, dur * 1000);
      var proof = { id: 'ad-' + Date.now(), ts: new Date().toISOString(),
        sponsor: name, type: 'ad-schedule', durationSec: dur };
      try {
        var log = JSON.parse(global.localStorage.getItem('cb_ad_log_v1') || '[]');
        log.push(proof); log = log.slice(-200);
        global.localStorage.setItem('cb_ad_log_v1', JSON.stringify(log));
      } catch (e) {}
      try { global.dispatchEvent(new CustomEvent('cb-ad-aired', { detail: proof })); } catch (e) {}
      if (typeof global.__relayPublish === 'function') {
        try { global.__relayPublish('proof', proof); } catch (e) {}
      }
      return proof;
    }
    function tick(fakeDate) {
      var st = global.__controlState || {};
      var sched = Array.isArray(st.adSchedule) ? st.adSchedule : [];
      var parts = chicagoParts(fakeDate || new Date());
      var aired = airedToday(parts.day);
      if (showing || Date.now() - lastAdAt < 600000) return 'cooldown';
      for (var i = 0; i < sched.length; i++) {
        var entry = sched[i];
        if (!entry || entry.enabled === false) continue;
        var due = dueSlot(entry, parts, aired);
        if (!due) continue;
        if (blocked()) return 'blocked:' + blocked(); /* retry next tick within grace */
        markAired(parts.day, due.key);
        airCard(entry, due);
        return 'aired:' + due.key;
      }
      return 'none';
    }
    var timer = setInterval(function () { try { tick(); } catch (e) {} }, 20000);
    var api = { tick: tick, airCard: airCard, slotsFor: slotsFor,
      log: function () {
        try { return JSON.parse(global.localStorage.getItem('cb_ad_log_v1') || '[]'); }
        catch (e) { return []; } },
      stop: function () { clearInterval(timer); } };
    global.__adSchedule = api;
    return api;
  }
  var api = { start: start, slotsFor: slotsFor, dueSlot: dueSlot,
              chicagoParts: chicagoParts, sponsorName: sponsorName };
  global.CoastBeaconAds = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global.document) {
    /* scripts sit at end of <body>: dock/body already parsed, start now;
       if loaded in <head>, start() returns null and we retry on DCL */
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
