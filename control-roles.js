/* ============================================================
   Coast Beacon — CREW ROLES / PIN LOCK (module 16, control)
   Snippet only: does NOT edit control.html. Auto-starts.
   Integration: <script src="control-roles.js"></script>
   (load LAST, after other control snippets, so injected tabs
   get locked too; a MutationObserver re-applies anyway.)

   Levels:
   - Admin: everything, incl. Settings/token + setting PINs.
   - Operator: TAKE/CUT, scenes, videos, GFX, lower third,
     rundown, cues, camera, deck, audience, ad schedule.
     No Settings (token, relay/alert topics, PINs).
   - Viewer: monitors + Audience numbers only. All controls
     disabled/hidden. Default role when PINs are set.
   PINs: 4–8 digits, stored SHA-256-hashed in localStorage
   cb_roles_v1 (never plaintext). First run (no PINs): role is
   Admin and Settings shows "Set crew PINs". Auto-lock after
   30 min idle back to Viewer (if PINs set).

   HONEST LIMIT: this is client-side only. Anyone with browser
   devtools, or who copies the GitHub token out of localStorage,
   bypasses it completely. It stops a crew member / kid /
   curious guest from fat-fingering TAKE on an open control
   room — it is not account security. Real protection = don't
   share the token, use separate browser profiles, lock the OS.
   ============================================================ */
(function (global) {
  'use strict';
  var RANK = { viewer: 0, operator: 1, admin: 2 };
  /* tab id -> minimum role */
  var TAB_ROLE = { scenes: 'operator', videos: 'operator', gfx: 'operator',
    lower: 'operator', rundown: 'operator', score: 'operator', cues: 'operator',
    camera: 'operator', deck: 'operator', ads: 'operator', proof: 'operator',
    shoutouts: 'operator', audience: 'viewer', settings: 'admin' };
  function sha256(text) {
    if (global.crypto && global.crypto.subtle && global.TextEncoder)
      return global.crypto.subtle.digest('SHA-256', new TextEncoder().encode('cb-pin:' + text))
        .then(function (buf) {
          return Array.prototype.map.call(new Uint8Array(buf), function (b) {
            return ('0' + b.toString(16)).slice(-2); }).join('');
        });
    /* fallback (non-secure context): FNV-1a, clearly weaker */
    var h = 0x811c9dc5, s = 'cb-pin:' + text;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
    return Promise.resolve('fnv' + h.toString(16));
  }
  function start(opts) {
    opts = opts || {};
    if (global.__cbRoles && !opts.force) return global.__cbRoles;
    var doc = global.document;
    if (!doc || !doc.body) return null;
    var pins = {};
    try { pins = JSON.parse(global.localStorage.getItem('cb_roles_v1') || '{}'); } catch (e) {}
    var hasPins = !!(pins.admin || pins.operator);
    var role = hasPins ? 'viewer' : 'admin';
    try {
      var saved = global.sessionStorage.getItem('cb_role');
      if (hasPins && saved && RANK[saved] != null) role = saved;
    } catch (e) {}
    var idleTimer = null;

    /* ---- UI: role badge + lock button in menubar ---- */
    var bar = doc.getElementById('conn') || doc.body;
    var badge = doc.createElement('button');
    badge.id = 'cb-role-btn'; badge.title = 'Crew role — tap to switch / lock';
    bar.insertBefore(badge, bar.firstChild);
    /* ---- Settings section ---- */
    var host = doc.getElementById('tab-settings') || doc.body;
    var sec = doc.createElement('div'); sec.id = 'cb-roles-sec';
    sec.innerHTML =
      '<h3>Crew roles (PIN lock)</h3>' +
      '<p class="note">Admin = everything. Operator = run the show, no Settings/token. ' +
      'Viewer = monitors + audience only. <b>Client-side only</b> — it stops fat-fingers on an ' +
      'open control room, not someone with devtools or the token. Auto-locks to Viewer after 30 min idle.</p>' +
      '<div class="row"><div><label>Admin PIN (4–8 digits)</label>' +
      '<input id="cb-pin-admin" type="password" inputmode="numeric" autocomplete="off" placeholder="••••"></div>' +
      '<div><label>Operator PIN</label>' +
      '<input id="cb-pin-operator" type="password" inputmode="numeric" autocomplete="off" placeholder="••••"></div></div>' +
      '<div class="row" style="margin-top:12px"><button class="big" id="cb-pin-save">Save PINs</button>' +
      '<button id="cb-pin-clear">Remove PINs (no lock)</button></div>' +
      '<p class="note" id="cb-pin-msg" style="margin-top:8px"></p>';
    host.appendChild(sec);
    var $ = function (id) { return doc.getElementById(id); };
    function msg(m) { if ($('cb-pin-msg')) $('cb-pin-msg').textContent = m; }

    function apply() {
      badge.textContent = 'Role: ' + role.charAt(0).toUpperCase() + role.slice(1) +
        (hasPins ? ' 🔒' : '');
      doc.body.classList.remove('cb-role-viewer', 'cb-role-operator', 'cb-role-admin');
      doc.body.classList.add('cb-role-' + role);
      /* tabs */
      doc.querySelectorAll('#dock .tabs button').forEach(function (b) {
        var need = TAB_ROLE[b.dataset.tab] || 'operator';
        b.style.display = RANK[role] >= RANK[need] ? '' : 'none';
      });
      /* if current tab just got locked, fall back to Audience/Home */
      var on = doc.querySelector('.tabpage.on');
      if (on) {
        var need2 = TAB_ROLE[on.id.replace(/^tab-/, '')] || 'operator';
        if (RANK[role] < RANK[need2] && typeof global.tab === 'function')
          global.tab(doc.getElementById('tab-audience') ? 'audience' : 'scenes');
      }
      /* transition bar + settings section */
      var trans = doc.getElementById('transbar');
      if (trans) trans.style.display = RANK[role] >= 1 ? '' : 'none';
      sec.style.display = role === 'admin' ? '' : 'none';
      /* disable controls in locked tabpages (belt + braces vs CSS) */
      doc.querySelectorAll('.tabpage').forEach(function (p) {
        var need = TAB_ROLE[p.id.replace(/^tab-/, '')] || 'operator';
        var locked = RANK[role] < RANK[need];
        p.querySelectorAll('button,input,select,textarea').forEach(function (el) {
          if (locked) { el.dataset.cbWasDisabled = el.disabled ? '1' : ''; el.disabled = true; }
          else if (el.dataset.cbWasDisabled != null) {
            el.disabled = el.dataset.cbWasDisabled === '1'; delete el.dataset.cbWasDisabled;
          }
        });
      });
      try { global.sessionStorage.setItem('cb_role', role); } catch (e) {}
    }
    function setRole(r) { role = r; apply(); armIdle(); }
    function armIdle() {
      clearTimeout(idleTimer);
      if (!hasPins || role === 'viewer') return;
      idleTimer = setTimeout(function () { setRole('viewer'); }, 30 * 60000);
    }
    ['click', 'keydown', 'touchstart'].forEach(function (ev) {
      doc.addEventListener(ev, armIdle, { passive: true });
    });
    badge.onclick = function () {
      if (!hasPins) { msg('No PINs set yet — set them in Settings → Crew roles.'); 
        if (typeof global.tab === 'function') global.tab('settings'); return; }
      var pin = prompt('Enter crew PIN (blank = lock to Viewer):');
      if (pin == null) return;
      if (!pin) { setRole('viewer'); return; }
      sha256(pin.trim()).then(function (h) {
        if (pins.admin && h === pins.admin) setRole('admin');
        else if (pins.operator && h === pins.operator) setRole('operator');
        else alert('Wrong PIN. Staying ' + role + '.');
      });
    };
    $('cb-pin-save').onclick = function () {
      var a = $('cb-pin-admin').value.trim(), o = $('cb-pin-operator').value.trim();
      if (!/^\d{4,8}$/.test(a)) { msg('Admin PIN must be 4–8 digits.'); return; }
      if (o && !/^\d{4,8}$/.test(o)) { msg('Operator PIN must be 4–8 digits (or blank for none).'); return; }
      if (o && o === a) { msg('Admin and Operator PINs must differ.'); return; }
      Promise.all([sha256(a), o ? sha256(o) : Promise.resolve('')]).then(function (hs) {
        pins = { admin: hs[0], operator: hs[1] || '' };
        hasPins = true;
        try { global.localStorage.setItem('cb_roles_v1', JSON.stringify(pins)); } catch (e) {}
        $('cb-pin-admin').value = ''; $('cb-pin-operator').value = '';
        setRole('admin');
        msg('PINs saved (hashed, this browser only). Tap the Role button to lock/switch.');
      });
    };
    $('cb-pin-clear').onclick = function () {
      if (!confirm('Remove crew PINs? Control room will be fully open on this browser.')) return;
      pins = {}; hasPins = false;
      try { global.localStorage.removeItem('cb_roles_v1'); } catch (e) {}
      setRole('admin'); msg('PINs removed.');
    };
    /* re-apply when other snippets inject tabs later */
    if (global.MutationObserver) {
      var pending = false;
      new MutationObserver(function () {
        if (pending) return; pending = true;
        setTimeout(function () { pending = false; apply(); }, 300);
      }).observe(doc.getElementById('dock') || doc.body, { childList: true, subtree: false });
    }
    apply(); armIdle();
    var api = { role: function () { return role; }, setRole: setRole,
      lock: function () { setRole(hasPins ? 'viewer' : 'admin'); },
      hasPins: function () { return hasPins; } };
    global.__cbRoles = api;
    return api;
  }
  var api = { start: start, TAB_ROLE: TAB_ROLE };
  global.CoastBeaconRoles = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global.document) {
    /* scripts sit at end of <body>: dock/body already parsed, start now;
       if loaded in <head>, start() returns null and we retry on DCL */
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
