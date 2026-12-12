/* ============================================================
   Coast Beacon — BACKUP PLAN checklist (module 18, control)
   Snippet only: does NOT edit control.html. Auto-starts,
   injects into #tab-settings. Companion doc: BACKUP-PLAN.md.
   (Module 8 already built backup.html + snapshot zip; this is
   the human checklist that keeps them current.)
   Check state persists in localStorage cb_backup_plan_v1 with
   dates; "stale" items (>35 days) flag themselves.
   ============================================================ */
(function (global) {
  'use strict';
  var ITEMS = [
    ['snapshot', 'Snapshot zip rebuilt + copied OFF this machine (USB/cloud)', 'Monthly, and after any big channel change. Module 8: build_snapshot.py.'],
    ['obs-export', 'OBS Scene Collection + Profile exported', 'OBS → Scene Collection → Export; Profile → Export. Save with the snapshot.'],
    ['backup-test', 'backup.html standby slate tested (kill Pages path, watch it slate + recover)', 'Quarterly. Untested backup = no backup.'],
    ['token', 'GitHub token expiry checked / rotated', 'Fine-grained tokens expire. Note the date; rotate before it lapses mid-show.'],
    ['topics', 'Relay + alert topics noted somewhere private (password manager)', 'Rotating either means re-subscribing phone / re-learning channel.'],
    ['control-json', 'control.json + sponsors.json copied somewhere safe', 'They are in the public repo (git history is a backup), but a local copy is faster.'],
    ['second-machine', 'Second machine can run the channel (OBS + backup.html local)', 'Laptop with the snapshot unzipped + python -m http.server tested once.'],
    ['hotspot', 'Phone hotspot tested as internet backup', 'Channel + control on hotspot for 10 min. Know the data cost before you need it.'],
    ['sponsor-files', 'Sponsor logos/ads backed up (Green Owl spots, logos, QR)', 'Source files, not just what is deployed.'],
    ['pins', 'Crew PINs + role setup noted (who has Operator)', 'Module 16. Change PINs when crew changes.']
  ];
  function start(opts) {
    opts = opts || {};
    if (global.__cbBackupPlan && !opts.force) return global.__cbBackupPlan;
    var doc = global.document;
    if (!doc || !doc.body) return null;
    var host = doc.getElementById('tab-settings') || doc.body;
    var sec = doc.createElement('div'); sec.id = 'cb-backup-plan-sec';
    sec.innerHTML = '<h3>Backup plan checklist</h3>' +
      '<p class="note">Check items off as you do them — dates stick in this browser. ' +
      'Anything over 35 days flags stale. Full plan: BACKUP-PLAN.md. ' +
      'Standby page: <a href="backup.html">backup.html</a>.</p><div id="cb-bp-list"></div>';
    host.appendChild(sec);
    var state = {};
    try { state = JSON.parse(global.localStorage.getItem('cb_backup_plan_v1') || '{}'); } catch (e) {}
    function save() {
      try { global.localStorage.setItem('cb_backup_plan_v1', JSON.stringify(state)); } catch (e) {}
    }
    function render() {
      var box = doc.getElementById('cb-bp-list');
      box.innerHTML = '';
      ITEMS.forEach(function (it) {
        var at = state[it[0]] || 0;
        var stale = at && Date.now() - at > 35 * 86400000;
        var row = doc.createElement('label');
        row.className = 'chk'; row.style.alignItems = 'flex-start';
        row.innerHTML = '<input type="checkbox"><span><b></b><br><span class="note"></span></span>';
        var cb = row.querySelector('input');
        cb.checked = !!at;
        row.querySelector('b').textContent = it[1];
        row.querySelector('.note').textContent = it[2] +
          (at ? ' — done ' + new Date(at).toLocaleDateString() + (stale ? ' ⚠ STALE (>35 days)' : '') : ' — not done yet');
        if (stale) row.querySelector('.note').style.color = 'var(--acc)';
        cb.onchange = function () {
          if (cb.checked) state[it[0]] = Date.now(); else delete state[it[0]];
          save(); render();
        };
        box.appendChild(row);
      });
    }
    render();
    var api = { items: ITEMS, state: function () { return state; } };
    global.__cbBackupPlan = api;
    return api;
  }
  var api = { start: start, ITEMS: ITEMS };
  global.CoastBeaconBackupPlan = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global.document) {
    /* scripts sit at end of <body>: dock/body already parsed, start now;
       if loaded in <head>, start() returns null and we retry on DCL */
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
