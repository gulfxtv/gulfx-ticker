/* ============================================================
   Coast Beacon — CREW SECURITY (upgrade of control-roles.js)
   Snippet only: does NOT edit control.html. Auto-starts.
   Integration: <script src="control-security.js"></script>
   Load LAST (after other control snippets, incl. Music) so
   injected tabs get gated too; a MutationObserver re-applies.
   Coordinator: load this INSTEAD of control-roles.js — do not
   load both (this file registers the same globals; if the old
   file ran first, this one takes over the same badge/section
   ids and __cbRoles object).

   COMPATIBILITY with control-roles.js (existing API kept):
   - global.CoastBeaconRoles = { start, TAB_ROLE }  (+ extras)
   - global.__cbRoles = { role(), setRole(r), lock(), hasPins() }
     (+ extras below). Same object also at __cbSecurity, and
     CoastBeaconSecurity aliases CoastBeaconRoles.
   - Same role names/ranks, same TAB_ROLE map (+ music:operator),
     same body classes cb-role-viewer/operator/admin, same tab
     hiding + control disabling, same sessionStorage cb_role,
     same badge id cb-role-btn, same Settings section id
     cb-roles-sec, PINs still 4–8 digits, blank PIN = lock.
   - Existing cb_roles_v1 storage is migrated (see below), so
     crew PINs keep working across the swap.

   WHAT'S NEW vs control-roles.js:
   - Salted hashes: SHA-256(salt + ':' + PIN) via crypto.subtle,
     per-PIN random salt, stored in cb_security_v2. Plaintext
     PINs found in cb_roles_v1 are hashed+salted on first run
     and the plaintext key is deleted. Legacy unsalted hashes
     (64-hex SHA-256 or the old fnv fallback) cannot be re-salted
     without the PIN, so they verify as-is and are transparently
     upgraded to salted hashes on the next successful login.
   - Session timeout: configurable in Settings (minutes of
     inactivity -> lock to Viewer), default 30, 0 = never
     (not recommended). Persisted in cb_security_v2.
   - Explicit Lock button in the menubar (next to Role badge).
   - Role audit log in localStorage cb_security_audit_v1
     (capped 500): timestamped login success/failure, lock
     (manual/timeout/blank), PIN set/clear, migration, hash
     upgrade, timeout change. View + clear in Settings (Admin).
     Clearing leaves one "audit-cleared" entry — the clear
     itself is on the record.
   - Gating hooks for other modules:
       __cbRoles.can('operator')            -> bool
       __cbRoles.requireRole('admin', 'X')  -> bool (+ status msg)
       __cbRoles.guard('operator', fn)      -> runs fn if allowed
       __cbRoles.onRoleChange(cb)           -> unsubscribe fn
       DOM: data-cb-min-role="operator" on any element disables
            it below that role; add data-cb-gate="hide" to hide
            instead. Re-applied on every role change.

   HONEST LIMIT: client-side only, same as before. Salted
   hashing stops someone reading the PIN out of localStorage;
   it does not stop devtools, editing localStorage, or copying
   the GitHub token out of this browser. It stops a crew member
   / kid / curious guest fat-fingering TAKE on an open control
   room — it is not account security. Real protection = don't
   share the token, separate browser profiles, lock the OS.
   The audit log is likewise local and erasable by anyone with
   devtools; it is a crew record, not evidence.
   ============================================================ */
(function (global) {
  'use strict';
  var RANK = { viewer: 0, operator: 1, admin: 2 };
  var TAB_ROLE = { scenes: 'operator', videos: 'operator', gfx: 'operator',
    lower: 'operator', rundown: 'operator', score: 'operator', cues: 'operator',
    camera: 'operator', deck: 'operator', ads: 'operator', proof: 'operator',
    shoutouts: 'operator', music: 'operator', audience: 'viewer', settings: 'admin',
    setup: 'admin', director: 'operator', ticker: 'operator', graphics: 'operator',
    sponsors: 'operator', fbcomments: 'operator', ships: 'operator', stream: 'operator',
    tests: 'operator' }; /* setup holds the GitHub token: admin, not operator (audit Dec 12) */
  var STORE_KEY = 'cb_security_v2', LEGACY_KEY = 'cb_roles_v1',
      AUDIT_KEY = 'cb_security_audit_v1', AUDIT_CAP = 500,
      DEFAULT_TIMEOUT_MIN = 30;

  function validPin(pin) { return /^\d{4,8}$/.test(String(pin || '')); }
  function canRole(role, min) {
    return RANK[role] != null && RANK[min] != null && RANK[role] >= RANK[min];
  }
  function hex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) {
      return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function randomSalt() {
    if (global.crypto && global.crypto.getRandomValues) {
      var a = new Uint8Array(16); global.crypto.getRandomValues(a); return hex(a.buffer);
    }
    return 's' + Date.now().toString(16) + Math.random().toString(16).slice(2);
  }
  function sha256Hex(text) {
    if (global.crypto && global.crypto.subtle && global.TextEncoder)
      return global.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
        .then(hex);
    /* fallback (non-secure context): FNV-1a, clearly weaker */
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
    return Promise.resolve('fnv' + h.toString(16));
  }
  /* -> {algo:'sha256-salted', salt, hash} (algo notes fnv fallback) */
  function hashPin(pin, salt) {
    salt = salt || randomSalt();
    return sha256Hex(salt + ':' + pin).then(function (h) {
      return { algo: h.indexOf('fnv') === 0 ? 'fnv-salted' : 'sha256-salted',
               salt: salt, hash: h };
    });
  }
  function timingSafeEq(a, b) {
    a = String(a); b = String(b);
    if (a.length !== b.length) return false;
    var d = 0;
    for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
  }
  /* Verify a PIN against a stored record. Records:
     {algo:'sha256-salted'|'fnv-salted', salt, hash}  current
     {algo:'sha256-legacy', hash}  old unsalted 'cb-pin:'+pin
     {algo:'fnv-legacy', hash}     old fallback
     Resolves {ok, needsUpgrade}. */
  function verifyPin(pin, rec) {
    if (!rec || !rec.hash) return Promise.resolve({ ok: false, needsUpgrade: false });
    var text = (rec.algo === 'sha256-legacy' || rec.algo === 'fnv-legacy')
      ? 'cb-pin:' + pin : rec.salt + ':' + pin;
    return sha256Hex(text).then(function (h) {
      var ok = timingSafeEq(h, rec.hash);
      return { ok: ok, needsUpgrade: ok && /-legacy$/.test(rec.algo || '') };
    });
  }
  /* Classify a legacy cb_roles_v1 value. Pure / node-testable.
     Returns {kind:'plaintext'|'sha256-legacy'|'fnv-legacy'|'empty'|'unknown', value} */
  function classifyLegacy(value) {
    if (!value) return { kind: 'empty', value: '' };
    var v = String(value);
    if (validPin(v)) return { kind: 'plaintext', value: v };
    if (/^[0-9a-f]{64}$/i.test(v)) return { kind: 'sha256-legacy', value: v.toLowerCase() };
    if (/^fnv[0-9a-f]+$/i.test(v)) return { kind: 'fnv-legacy', value: v };
    return { kind: 'unknown', value: v };
  }
  /* Audit store over any {getItem,setItem,removeItem} storage. */
  function createAuditStore(storage, cap) {
    cap = cap || AUDIT_CAP;
    function read() {
      try {
        var a = JSON.parse(storage.getItem(AUDIT_KEY) || '[]');
        return Array.isArray(a) ? a : [];
      } catch (e) { return []; }
    }
    function write(a) {
      try { storage.setItem(AUDIT_KEY, JSON.stringify(a.slice(-cap))); } catch (e) {}
    }
    return {
      log: function (type, role, detail) {
        var a = read();
        a.push({ ts: Date.now(), type: String(type), role: role || null,
                 detail: detail ? String(detail).slice(0, 200) : '' });
        write(a);
        return a[a.length - 1];
      },
      list: read,
      clear: function (role) {
        write([]);
        return this.log('audit-cleared', role, 'audit log cleared from Settings');
      }
    };
  }

  function start(opts) {
    opts = opts || {};
    if (global.__cbSecurity && !opts.force) return global.__cbSecurity;
    var doc = global.document;
    if (!doc || !doc.body) return null;
    var storage = global.localStorage;
    var audit = createAuditStore(storage);

    /* ---- load / migrate storage ---- */
    var store = null;
    try { store = JSON.parse(storage.getItem(STORE_KEY) || 'null'); } catch (e) {}
    if (!store || store.v !== 2) store = { v: 2, pins: {}, timeoutMin: DEFAULT_TIMEOUT_MIN };
    if (typeof store.timeoutMin !== 'number') store.timeoutMin = DEFAULT_TIMEOUT_MIN;
    function saveStore() {
      try { storage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) {}
    }
    var migrationDone = Promise.resolve(false);
    (function migrateLegacy() {
      var legacy = null;
      try { legacy = JSON.parse(storage.getItem(LEGACY_KEY) || 'null'); } catch (e) {}
      if (!legacy || (store.pins.admin || store.pins.operator)) {
        if (legacy) { try { storage.removeItem(LEGACY_KEY); } catch (e) {} }
        return;
      }
      var jobs = [], notes = [];
      ['admin', 'operator'].forEach(function (r) {
        var c = classifyLegacy(legacy[r]);
        if (c.kind === 'plaintext') {
          jobs.push(hashPin(c.value).then(function (rec) { store.pins[r] = rec; }));
          notes.push(r + ' plaintext PIN hashed+salted');
        } else if (c.kind === 'sha256-legacy' || c.kind === 'fnv-legacy') {
          store.pins[r] = { algo: c.kind, hash: c.value };
          notes.push(r + ' legacy hash kept, upgrades on next login');
        } else if (c.kind === 'unknown') {
          notes.push(r + ' unrecognized legacy value dropped');
        }
      });
      migrationDone = Promise.all(jobs).then(function () {
        saveStore();
        try { storage.removeItem(LEGACY_KEY); } catch (e) {}
        if (notes.length) audit.log('migrated', null, notes.join('; '));
        refreshHasPins(); apply(); renderAudit();
        return true;
      });
    })();

    /* Legacy PINs count as "PINs set" synchronously, before the async
       migration finishes — otherwise first run after the swap would
       briefly start as Admin with the room open. */
    var legacyPresent = false;
    try {
      var lg = JSON.parse(storage.getItem(LEGACY_KEY) || 'null');
      legacyPresent = !!(lg && (lg.admin || lg.operator));
    } catch (e) {}
    var hasPins = !!(store.pins.admin || store.pins.operator) || legacyPresent;
    function refreshHasPins() { hasPins = !!(store.pins.admin || store.pins.operator); }
    var role = hasPins ? 'viewer' : 'admin';
    try {
      var savedRole = global.sessionStorage.getItem('cb_role');
      var savedAt = Number(global.sessionStorage.getItem('cb_role_at')) || 0;
      var idleMs = store.timeoutMin ? store.timeoutMin * 60000 : 0;
      /* a restored tab days later must not resurrect an unlocked session */
      if (hasPins && savedRole && RANK[savedRole] != null &&
          (!idleMs || (savedAt && Date.now() - savedAt < idleMs))) role = savedRole;
    } catch (e) {}
    var listeners = [], idleTimer = null, lastActivity = Date.now();

    /* ---- UI: role badge + lock button in menubar ---- */
    var bar = doc.getElementById('conn') || doc.body;
    var badge = doc.getElementById('cb-role-btn');
    if (!badge) {
      badge = doc.createElement('button'); badge.id = 'cb-role-btn';
      bar.insertBefore(badge, bar.firstChild);
    }
    badge.title = 'Crew role — tap to switch PIN';
    var lockBtn = doc.getElementById('cb-lock-btn');
    if (!lockBtn) {
      lockBtn = doc.createElement('button'); lockBtn.id = 'cb-lock-btn';
      lockBtn.textContent = '🔒 Lock';
      lockBtn.title = 'Lock control room to Viewer now';
      if (badge.nextSibling) bar.insertBefore(lockBtn, badge.nextSibling);
      else bar.appendChild(lockBtn);
    }

    /* ---- Settings section (same id as control-roles.js) ---- */
    var host = doc.getElementById('tab-settings') || doc.body;
    var oldSec = doc.getElementById('cb-roles-sec');
    if (oldSec) oldSec.parentNode.removeChild(oldSec);
    var sec = doc.createElement('div'); sec.id = 'cb-roles-sec';
    sec.innerHTML =
      '<h3>Crew security (PIN lock)</h3>' +
      '<p class="note">Admin = everything. Operator = run the show, no Settings/token. ' +
      'Viewer = monitors + audience only. PINs are stored <b>salted + SHA-256 hashed</b> in this ' +
      'browser. <b>Client-side only</b> — hashing stops the PIN being read out of storage; it does ' +
      'not stop devtools or someone copying the token. It stops fat-fingers on an open control ' +
      'room, not a determined person. Lock the OS / use separate browser profiles for real protection.</p>' +
      '<div class="row"><div><label>Admin PIN (4–8 digits)</label>' +
      '<input id="cb-pin-admin" type="password" inputmode="numeric" autocomplete="off" placeholder="••••"></div>' +
      '<div><label>Operator PIN</label>' +
      '<input id="cb-pin-operator" type="password" inputmode="numeric" autocomplete="off" placeholder="••••"></div>' +
      '<div><label>Auto-lock after idle (minutes, 0 = never)</label>' +
      '<input id="cb-timeout-min" type="number" min="0" max="480" step="1"></div></div>' +
      '<div class="row" style="margin-top:12px;flex-wrap:wrap"><button class="big" id="cb-pin-save">Save PINs</button>' +
      '<button id="cb-timeout-save">Save timeout</button>' +
      '<button id="cb-pin-clear">Remove PINs (no lock)</button></div>' +
      '<p class="note" id="cb-pin-msg" style="margin-top:8px"></p>' +
      '<p class="note" id="cb-session-note"></p>' +
      '<h3>Role audit log</h3>' +
      '<p class="note">Logins, locks, PIN and timeout changes on <b>this browser</b> ' +
      '(last ' + AUDIT_CAP + ' entries). Local and erasable with devtools — a crew record, not evidence.</p>' +
      '<div id="cb-audit-list" style="max-height:260px;overflow:auto;border:1px solid var(--edge,#33475e);' +
      'border-radius:10px;padding:10px;font-size:13px"></div>' +
      '<div class="row" style="margin-top:10px"><button id="cb-audit-refresh">Refresh log</button>' +
      '<button id="cb-audit-clear">Clear log</button></div>';
    host.appendChild(sec);
    var $ = function (id) { return doc.getElementById(id); };
    function msg(m) { if ($('cb-pin-msg')) $('cb-pin-msg').textContent = m; }
    $('cb-timeout-min').value = store.timeoutMin;

    function renderAudit() {
      var box = $('cb-audit-list'); if (!box) return;
      box.textContent = '';
      var entries = audit.list().slice(-100).reverse();
      if (!entries.length) { box.textContent = 'No entries yet.'; return; }
      entries.forEach(function (e) {
        var line = doc.createElement('div');
        line.textContent = new Date(e.ts).toLocaleString() + ' — ' + e.type +
          (e.role ? ' [' + e.role + ']' : '') + (e.detail ? ' — ' + e.detail : '');
        box.appendChild(line);
      });
    }
    function sessionNote() {
      var el = $('cb-session-note'); if (!el) return;
      if (!hasPins) el.textContent = 'No PINs set — control room is fully open on this browser.';
      else if (role === 'viewer') el.textContent = 'Locked to Viewer. Tap the Role button and enter a PIN to unlock.';
      else if (!store.timeoutMin) el.textContent = 'Session: ' + role + ', auto-lock OFF (timeout 0). Use the Lock button.';
      else {
        var left = Math.max(0, Math.ceil((store.timeoutMin * 60000 - (Date.now() - lastActivity)) / 60000));
        el.textContent = 'Session: ' + role + ', auto-locks after ' + store.timeoutMin +
          ' min idle (~' + left + ' min left).';
      }
    }

    /* ---- gating ---- */
    function apply() {
      badge.textContent = 'Role: ' + role.charAt(0).toUpperCase() + role.slice(1) +
        (hasPins ? ' 🔒' : '');
      lockBtn.style.display = (hasPins && role !== 'viewer') ? '' : 'none';
      doc.body.classList.remove('cb-role-viewer', 'cb-role-operator', 'cb-role-admin');
      doc.body.classList.add('cb-role-' + role);
      doc.querySelectorAll('#dock .tabs button').forEach(function (b) {
        var need = TAB_ROLE[b.dataset.tab] || 'operator';
        b.style.display = canRole(role, need) ? '' : 'none';
      });
      var on = doc.querySelector('.tabpage.on');
      if (on) {
        var need2 = TAB_ROLE[on.id.replace(/^tab-/, '')] || 'operator';
        if (!canRole(role, need2) && typeof global.tab === 'function')
          global.tab(doc.getElementById('tab-audience') ? 'audience' : 'scenes');
      }
      var trans = doc.getElementById('transbar');
      if (trans) {
        trans.style.display = canRole(role, 'operator') ? '' : 'none';
        /* hidden is not disabled: hotkeys/deck/programmatic clicks
           still fired TAKE for a locked Viewer (final audit) */
        trans.querySelectorAll('button,select').forEach(function (el) {
          el.disabled = !canRole(role, 'operator');
        });
      }
      var muteBtn = doc.getElementById('cb-mute-btn');
      if (muteBtn) muteBtn.disabled = !canRole(role, 'operator');
      sec.style.display = role === 'admin' ? '' : 'none';
      doc.querySelectorAll('.tabpage').forEach(function (p) {
        var need = TAB_ROLE[p.id.replace(/^tab-/, '')] || 'operator';
        var locked = !canRole(role, need);
        p.querySelectorAll('button,input,select,textarea').forEach(function (el) {
          if (locked) { el.dataset.cbWasDisabled = el.disabled ? '1' : ''; el.disabled = true; }
          else if (el.dataset.cbWasDisabled != null) {
            el.disabled = el.dataset.cbWasDisabled === '1'; delete el.dataset.cbWasDisabled;
          }
        });
      });
      /* generic hook: data-cb-min-role [+ data-cb-gate="hide"] */
      doc.querySelectorAll('[data-cb-min-role]').forEach(function (el) {
        var ok = canRole(role, el.getAttribute('data-cb-min-role'));
        if (el.getAttribute('data-cb-gate') === 'hide') el.style.display = ok ? '' : 'none';
        else if ('disabled' in el) el.disabled = !ok;
      });
      try { global.sessionStorage.setItem('cb_role', role);
            global.sessionStorage.setItem('cb_role_at', String(Date.now())); } catch (e) {}
      sessionNote();
    }
    function setRole(r, why) {
      if (RANK[r] == null) return;
      var prev = role; role = r;
      lastActivity = Date.now();
      apply(); armIdle();
      if (prev !== r) listeners.slice().forEach(function (cb) {
        try { cb(r, prev, why || ''); } catch (e) {}
      });
    }
    function lock(why) {
      if (!hasPins) { msg('No PINs set — nothing to lock. Set PINs in Settings → Crew security.'); return; }
      audit.log('lock', role, why || 'manual');
      setRole('viewer', why || 'manual');
      renderAudit();
    }
    function armIdle() {
      clearTimeout(idleTimer);
      if (!hasPins || role === 'viewer' || !store.timeoutMin) return;
      idleTimer = setTimeout(function () { lock('timeout after ' + store.timeoutMin + ' min idle'); },
        store.timeoutMin * 60000);
    }
    ['click', 'keydown', 'touchstart'].forEach(function (ev) {
      doc.addEventListener(ev, function () { lastActivity = Date.now(); armIdle(); },
        { passive: true });
    });
    setInterval(sessionNote, 30000);

    function tryPin(pin) {
      pin = String(pin || '').trim();
      var lo = store.lockout || {};
      if (lo.until && Date.now() < lo.until) {
        audit.log('login-locked', role, 'PIN entry locked out after repeated failures');
        renderAudit();
        return Promise.resolve('locked:' + Math.ceil((lo.until - Date.now()) / 1000));
      }
      return migrationDone.then(function () {
        return Promise.all([
          verifyPin(pin, store.pins.admin),
          verifyPin(pin, store.pins.operator)
        ]);
      }).then(function (res) {
        var matched = res[0].ok ? 'admin' : (res[1].ok ? 'operator' : null);
        if (!matched) {
          var lo2 = store.lockout || { fails: 0, until: 0 };
          lo2.fails = (lo2.fails || 0) + 1;
          if (lo2.fails >= 5) { lo2.until = Date.now() + 60000; lo2.fails = 0; }
          store.lockout = lo2; saveStore();
          audit.log('login-fail', role, 'wrong PIN entered' +
            (lo2.until > Date.now() ? ' — locked out 60s' : ''));
          renderAudit();
          return lo2.until > Date.now() ? 'locked:60' : null;
        }
        if (store.lockout) { store.lockout = { fails: 0, until: 0 }; saveStore(); }
        var idx = matched === 'admin' ? 0 : 1;
        var finish = function () {
          audit.log('login-success', matched, 'PIN accepted');
          setRole(matched, 'login');
          renderAudit();
          return matched;
        };
        if (res[idx].needsUpgrade) {
          return hashPin(pin).then(function (rec) {
            store.pins[matched] = rec; saveStore();
            audit.log('hash-upgraded', matched, 'legacy unsalted hash replaced with salted SHA-256');
            return finish();
          });
        }
        return finish();
      });
    }

    badge.onclick = function () {
      if (!hasPins) {
        msg('No PINs set yet — set them in Settings → Crew security.');
        if (typeof global.tab === 'function') global.tab('settings');
        return;
      }
      var pin = prompt('Enter crew PIN (blank = lock to Viewer):');
      if (pin == null) return;
      if (!pin.trim()) { lock('blank PIN'); return; }
      tryPin(pin).then(function (matched) {
        if (typeof matched === 'string' && matched.indexOf('locked:') === 0)
          alert('Too many wrong PINs — locked out for ' + matched.slice(7) + 's. Staying ' + role + '.');
        else if (!matched) alert('Wrong PIN. Staying ' + role + '.');
      });
    };
    lockBtn.onclick = function () { lock('manual Lock button'); };

    $('cb-pin-save').onclick = function () {
      var a = $('cb-pin-admin').value.trim(), o = $('cb-pin-operator').value.trim();
      if (!validPin(a)) { msg('Admin PIN must be 4–8 digits.'); return; }
      if (o && !validPin(o)) { msg('Operator PIN must be 4–8 digits (or blank for none).'); return; }
      if (o && o === a) { msg('Admin and Operator PINs must differ.'); return; }
      Promise.all([hashPin(a), o ? hashPin(o) : Promise.resolve(null)]).then(function (recs) {
        store.pins = { admin: recs[0] };
        if (recs[1]) store.pins.operator = recs[1];
        saveStore(); refreshHasPins();
        $('cb-pin-admin').value = ''; $('cb-pin-operator').value = '';
        audit.log('pins-set', 'admin', o ? 'admin + operator PINs set (salted hashes)' : 'admin PIN set (salted hash)');
        setRole('admin', 'pins-set'); renderAudit();
        msg('PINs saved (salted + hashed, this browser only). Tap Lock or the Role button to lock/switch.');
      });
    };
    $('cb-pin-clear').onclick = function () {
      if (!confirm('Remove crew PINs? Control room will be fully open on this browser.')) return;
      store.pins = {}; saveStore(); refreshHasPins();
      audit.log('pins-cleared', role, 'crew PINs removed');
      setRole('admin', 'pins-cleared'); renderAudit();
      msg('PINs removed.');
    };
    $('cb-timeout-save').onclick = function () {
      var v = Math.round(Number($('cb-timeout-min').value));
      if (isNaN(v) || v < 0 || v > 480) { msg('Timeout must be 0–480 minutes (0 = never, not recommended).'); return; }
      store.timeoutMin = v; saveStore();
      audit.log('timeout-changed', role, 'auto-lock set to ' + (v ? v + ' min idle' : 'never (0)'));
      lastActivity = Date.now(); armIdle(); sessionNote(); renderAudit();
      msg(v ? 'Auto-lock after ' + v + ' min idle.' : 'Auto-lock OFF. Use the Lock button — an open control room stays unlocked.');
    };
    $('cb-audit-refresh').onclick = renderAudit;
    $('cb-audit-clear').onclick = function () {
      if (!confirm('Clear the role audit log on this browser?')) return;
      audit.clear(role); renderAudit();
    };

    if (global.MutationObserver) {
      var pending = false;
      new MutationObserver(function () {
        if (pending) return; pending = true;
        setTimeout(function () { pending = false; apply(); }, 300);
      }).observe(doc.getElementById('dock') || doc.body, { childList: true, subtree: false });
    }
    /* funnel gate: every on-air write goes through writeControl.
       A locked Viewer (PINs set) cannot send, whatever path the
       click/hotkey/deck key took. Audience lease is read-side
       bookkeeping and stays allowed. */
    if (typeof global.writeControl === 'function' &&
        !global.writeControl.__cbRoleGated) {
      var innerWrite = global.writeControl;
      var gated = function (mut, label) {
        if (hasPins && !canRole(role, 'operator') &&
            label !== 'audience lease') {
          if (typeof global.status === 'function')
            global.status('Locked to Viewer — enter a crew PIN (Role button) to run the channel. Nothing was sent.');
          return Promise.resolve(false);
        }
        return innerWrite.call(global, mut, label);
      };
      gated.__cbRoleGated = true;
      global.writeControl = gated;
    }
    apply(); armIdle(); renderAudit();
    audit.log('start', role, hasPins ? 'control room opened, PINs set' : 'control room opened, no PINs set');
    renderAudit();

    var api = {
      /* --- compatible with control-roles.js --- */
      role: function () { return role; },
      setRole: function (r) { setRole(r, 'api'); },
      lock: function () { lock('api'); },
      hasPins: function () { return hasPins; },
      /* --- new hooks --- */
      can: function (min) { return canRole(role, min); },
      requireRole: function (min, label) {
        var ok = canRole(role, min);
        if (!ok && typeof global.status === 'function')
          global.status((label || 'That') + ' needs ' + min + ' — current role: ' + role + '.');
        return ok;
      },
      guard: function (min, fn) {
        if (!canRole(role, min)) return false;
        if (typeof fn === 'function') fn();
        return true;
      },
      onRoleChange: function (cb) {
        listeners.push(cb);
        return function () {
          var i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1);
        };
      },
      tryPin: tryPin,
      timeoutMin: function () { return store.timeoutMin; },
      auditLog: function () { return audit.list(); },
      clearAudit: function () { audit.clear(role); renderAudit(); },
      _migration: migrationDone
    };
    global.__cbRoles = api;      /* legacy handle */
    global.__cbSecurity = api;   /* new handle, same object */
    return api;
  }

  var api = { start: start, TAB_ROLE: TAB_ROLE, RANK: RANK,
              validPin: validPin, canRole: canRole, hashPin: hashPin,
              verifyPin: verifyPin, classifyLegacy: classifyLegacy,
              createAuditStore: createAuditStore };
  global.CoastBeaconRoles = api;    /* legacy global, kept compatible */
  global.CoastBeaconSecurity = api; /* new global, same object */
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global.document) {
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
