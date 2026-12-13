/* =====================================================================
   COAST BEACON CONTROL ROOM — SPONSOR PROOF TAB  [module 4]
   Luke, Dec 12 2026: sponsor proof-of-airing log.

   Load in control.html AFTER the main script:
     <script src="control-proof.js"></script>
   Adds a "Proof" tab to the dock (button + page, using the existing
   tab() switcher). If there is no dock, mounts into #proof-slot or
   the end of <body> instead — so it also renders standalone.

   Entries arrive three ways:
   1. Relay, live: if the relay module provides
      window.__relayOn('proof', cb) this subscribes to it; it also
      listens for 'cb-relay' / 'relay-message' CustomEvents with
      detail {topic:'proof', entry} and BroadcastChannel 'cb-relay'.
      Whichever the relay module actually ships, one of these lands.
   2. Manual import: paste JSON from the OBS browser profile
      (OBS Interact console: copy(__proofLog.exportJSON())).
   3. Whatever was received before — kept in this browser's
      localStorage (cb_proof_control_v1, cap 2000).

   Export CSV downloads every entry on file. Totals per sponsor
   (airings + seconds, split by scene/rail/overlay) sit on top.

   Honest limit (also printed in the tab): the master log lives in
   the OBS browser profile. Relay entries are only seen while this
   control room is open; anything aired while it was closed has to
   come in through the paste import.
   ===================================================================== */
(function () {
  'use strict';
  if (window.__proofTab) return;

  var KEY = 'cb_proof_control_v1', CAP = 2000;
  var entries = load();

  function load() {
    try { var a = JSON.parse(localStorage.getItem(KEY) || '[]');
      if (!Array.isArray(a)) return [];
      return a.map(norm).filter(Boolean); }
    catch (e) { return []; }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(entries.slice(-CAP))); } catch (e) {}
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function norm(e) {
    if (!e || !e.sponsor || !e.ts) return null;
    /* r5: monitors/previews never count as airings, even via paste import */
    if (e.monitor || e.preview || e.air === false ||
        /monitor|preview|control/i.test(String(e.source || e.origin || ''))) return null;
    var when = new Date(e.ts);
    if (isNaN(when.getTime())) return null; /* fuzzed ts crashed import */
    var type = ['scene', 'rail', 'overlay', 'ad-schedule'].indexOf(e.type) >= 0 ? e.type : 'scene';
    return {
      id: String(e.id || (when.getTime() + '|' + type + '|' + e.sponsor)),
      ts: when.toISOString(),
      sponsor: String(e.sponsor).replace(/\s+/g, ' ').trim(),
      type: type,
      durationSec: Math.max(0, Number(e.durationSec) || 0)
    };
  }
  function add(list, source) {
    var seen = {};
    entries.forEach(function (e) { seen[e.id] = 1; });
    var added = 0;
    (Array.isArray(list) ? list : [list]).forEach(function (raw) {
      var e = norm(raw);
      if (e && !seen[e.id]) { entries.push(e); seen[e.id] = 1; added++; }
    });
    entries.sort(function (a, b) { return a.ts < b.ts ? -1 : 1; });
    if (entries.length > CAP) entries = entries.slice(-CAP);
    save(); render();
    if (source) setMsg(added ? ('Added ' + added + ' entr' + (added === 1 ? 'y' : 'ies') + ' (' + source + ').')
                             : 'Nothing new — those entries were already on file.');
    return added;
  }

  /* ---------- UI ---------- */
  var page, msgEl;
  function setMsg(m) { if (msgEl) msgEl.textContent = m; }
  function fmtDur(sec) {
    sec = Math.round(sec);
    if (sec < 60) return sec + 's';
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? h + 'h ' : '') + m + 'm' + (s ? ' ' + s + 's' : '');
  }
  function totals() {
    var by = {};
    entries.forEach(function (e) {
      var t = by[e.sponsor] || (by[e.sponsor] = { sponsor: e.sponsor, n: 0, sec: 0, scene: 0, rail: 0, overlay: 0, 'ad-schedule': 0 });
      t.n++; t.sec += e.durationSec; t[e.type]++;
    });
    return Object.keys(by).map(function (k) { return by[k]; })
      .sort(function (a, b) { return b.sec - a.sec; });
  }
  function render() {
    if (!page) return;
    var tot = page.querySelector('#proof-totals');
    var rows = page.querySelector('#proof-rows');
    var count = page.querySelector('#proof-count');
    var t = totals();
    tot.innerHTML = t.length ? t.map(function (x) {
      return '<div class="srcrow" style="display:flex;gap:12px;padding:10px 4px;border-bottom:1px solid var(--edge,#24344a)">' +
        '<b style="flex:1">' + esc(x.sponsor) + '</b>' +
        '<span>' + x.n + ' airings</span><span>' + fmtDur(x.sec) + ' total</span>' +
        '<span style="color:var(--dim,#93a5ba)">scene ' + x.scene + ' &middot; rail ' + x.rail + ' &middot; overlay ' + x.overlay + ' &middot; scheduled ' + (x['ad-schedule'] || 0) + '</span></div>';
    }).join('') : '<p class="note">No sponsor airings on file yet.</p>';
    var latest = entries.slice(-200).reverse();
    rows.innerHTML = latest.map(function (e) {
      var d = new Date(e.ts);
      return '<tr><td style="padding:7px 8px;white-space:nowrap">' +
        esc(d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' ' +
            d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' })) +
        '</td><td style="padding:7px 8px">' + esc(e.sponsor) + '</td>' +
        '<td style="padding:7px 8px">' + esc(e.type) + '</td>' +
        '<td style="padding:7px 8px;text-align:right">' + e.durationSec + 's</td></tr>';
    }).join('');
    count.textContent = entries.length + ' entries on file' +
      (entries.length > 200 ? ' (showing latest 200; CSV has all)' : '');
  }
  function exportCSV() {
    var q = function (v) { var s = String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; /* CSV formula guard */
      return '"' + s.replace(/"/g, '""') + '"'; };
    var lines = ['timestamp_iso,local_time,sponsor,type,duration_sec'];
    entries.forEach(function (e) {
      lines.push([e.ts, q(new Date(e.ts).toLocaleString('en-US')), q(e.sponsor), e.type, e.durationSec].join(','));
    });
    var blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'coast-beacon-sponsor-proof-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    setMsg('CSV downloaded: ' + entries.length + ' entries.');
  }
  function importPaste() {
    var ta = page.querySelector('#proof-paste');
    var raw = (ta.value || '').trim();
    if (!raw) { setMsg('Paste the JSON from OBS first.'); return; }
    try {
      var j = JSON.parse(raw);
      var list = Array.isArray(j) ? j : (j.entries || j.log || []);
      if (!list.length) { setMsg('That JSON had no entries in it.'); return; }
      add(list, 'paste import');
      ta.value = '';
    } catch (e) { setMsg('Could not read that paste — it needs to be the exact JSON from copy(__proofLog.exportJSON()).'); }
  }

  function build() {
    page = document.createElement('div');
    page.className = 'tabpage'; page.id = 'tab-proof';
    page.innerHTML =
      '<h3>Sponsor proof of airing</h3>' +
      '<p class="note"><b>Where this log really lives:</b> in the OBS browser profile that runs the channel. ' +
      'Entries below are the ones this control room has seen live over the relay, plus anything you paste in. ' +
      'Airings that happened while this page was closed are <b>not</b> here until you import them: in OBS, ' +
      'right-click the channel source &rarr; Interact, open the console, run <code>copy(__proofLog.exportJSON())</code>, ' +
      'then paste below.</p>' +
      '<div id="proof-totals" style="margin:14px 0"></div>' +
      '<div class="row" style="display:flex;gap:10px;flex-wrap:wrap">' +
      '<button class="big" id="proof-csv">Export CSV</button>' +
      '<button id="proof-clear">Clear this browser\'s copy</button></div>' +
      '<label>Import from OBS (paste JSON)</label>' +
      '<textarea id="proof-paste" rows="4" placeholder="Paste copy(__proofLog.exportJSON()) output here"></textarea>' +
      '<button class="big" id="proof-import" style="width:100%;margin-top:10px">Import entries</button>' +
      '<p class="note" id="proof-msg" style="margin-top:10px"></p>' +
      '<h3 id="proof-count">0 entries on file</h3>' +
      '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:14px">' +
      '<thead><tr style="color:var(--dim,#93a5ba);text-align:left">' +
      '<th style="padding:7px 8px">When</th><th style="padding:7px 8px">Sponsor</th>' +
      '<th style="padding:7px 8px">Type</th><th style="padding:7px 8px;text-align:right">Duration</th></tr></thead>' +
      '<tbody id="proof-rows"></tbody></table></div>';
    msgEl = page.querySelector('#proof-msg');
    page.querySelector('#proof-csv').onclick = exportCSV;
    page.querySelector('#proof-import').onclick = importPaste;
    page.querySelector('#proof-clear').onclick = function () {
      if (!confirm('Clear the proof entries stored in THIS browser? The OBS master log is untouched.')) return;
      entries = []; save(); render(); setMsg('Cleared this browser\'s copy.');
    };

    var tabs = document.querySelector('#dock .tabs');
    var dock = document.getElementById('dock');
    if (tabs && dock) {
      var btn = document.createElement('button');
      btn.textContent = 'Proof'; btn.dataset.tab = 'proof';
      btn.onclick = function () { if (typeof window.tab === 'function') window.tab('proof'); };
      tabs.appendChild(btn);
      dock.appendChild(page);
    } else {
      var slot = document.getElementById('proof-slot') || document.body;
      page.classList.add('on'); page.style.display = 'block';
      slot.appendChild(page);
    }
    render();
  }

  /* ---------- relay intake (guarded, several shapes) ---------- */
  function onRelay(topic, entry) {
    if (topic && topic !== 'proof') return;
    add(entry && entry.entry ? entry.entry : entry, 'relay');
  }
  function wireRelay() {
    if (typeof window.__relayOn === 'function') {
      try { window.__relayOn('proof', function (e) { onRelay('proof', e); }); } catch (e) {}
    }
    ['cb-relay', 'relay-message'].forEach(function (name) {
      window.addEventListener(name, function (ev) {
        var d = ev && ev.detail;
        if (d) onRelay(d.topic, d.entry || d);
      });
    });
    try {
      var bc = new BroadcastChannel('cb-relay');
      bc.onmessage = function (ev) {
        var d = ev && ev.data;
        if (d) onRelay(d.topic, d.entry || d);
      };
    } catch (e) {}
  }

  function init() { build(); wireRelay(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.__proofTab = { add: add, entries: function () { return entries.slice(); }, exportCSV: exportCSV };
})();
