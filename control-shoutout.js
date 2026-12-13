/* =====================================================================
   COAST BEACON CONTROL ROOM — SHOUT-OUT QUEUE  [module 6]
   Luke, Dec 12 2026: viewer photo / shout-out queue.

   Load in control.html AFTER the main script:
     <script src="control-shoutout.js"></script>
   Adds a "Shout-Outs" tab to the dock (existing tab() switcher).
   No dock = mounts into #shoutout-slot or end of <body> (standalone).

   Pipeline, honestly: viewers submit by email (submit.html composes
   a mailto to info@gulfxtv.com — there is no public submissions
   backend and no public token). Luke reads the email, adds the
   entry here (name / message / photo URL), approves it, and hits
   Air Now. The queue persists in control.json state.shoutQueue;
   Air Now writes state.shoutout {id,name,message,photo,until} and
   channel-shoutout.js puts the card on air until `until`.

   Writes go through control.html's existing writeControl() (Luke's
   browser token, fresh read-modify-write, so other state keys are
   preserved; sendState()'s Object.assign also preserves these).
   Reads use the published control.json. Standalone (no writeControl)
   = local demo mode in this browser only, banner says so.

   Photo = URL only here. A photo emailed by a viewer has to be put
   somewhere with a URL first (uploaded to the repo / site) — this
   tab does not upload files.
   ===================================================================== */
(function () {
  'use strict';
  if (window.__shoutQueue) return;

  var queue = [], page, msgEl;
  var DEMO_KEY = 'cb_shoutqueue_demo_v1';
  var hasWriter = function () { return typeof window.writeControl === 'function'; };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function setMsg(m) { if (msgEl) msgEl.textContent = m; }
  function cleanEntry(e) {
    if (!e || !(e.name || e.message)) return null;
    return {
      id: String(e.id || ('so' + Date.now() + Math.floor(Math.random() * 1e4))),
      name: String(e.name || '').slice(0, 80),
      message: String(e.message || '').slice(0, 280),
      photo: (/^https?:\/\/[^\s"'<>]+$/i.test(String(e.photo || '')) ||
              /^[a-z0-9._\-/]+$/i.test(String(e.photo || '')))
             ? String(e.photo).slice(0, 2000) : '',
      status: ['pending', 'approved', 'rejected', 'aired'].indexOf(e.status) >= 0 ? e.status : 'pending',
      addedAt: Number(e.addedAt) || Date.now(),
      airedAt: Number(e.airedAt) || null
    };
  }

  /* ---------- persistence ---------- */
  function persist(mutState, label) {
    if (!hasWriter()) {
      try { localStorage.setItem(DEMO_KEY, JSON.stringify(queue)); } catch (e) {}
      setMsg(label + ' (demo mode — this browser only, nothing sent to air).');
      render();
      return Promise.resolve(true);
    }
    var snapshot = queue.slice();
    return window.writeControl(function (d) {
      d.state = d.state || {};
      d.state.shoutQueue = snapshot;
      if (mutState) mutState(d.state);
      d.state.updated = Date.now();
    }, label).then(function (ok) {
      render();
      setMsg(ok ? label + ' — saved.'
                : 'FAILED to save (' + label + ') — nothing reached the channel. Check token/relay, then retry.');
      return ok;
    }).catch(function () {
      render(); setMsg('FAILED to save (' + label + ') — nothing reached the channel.');
      return false;
    });
  }
  function refresh() {
    if (!hasWriter()) {
      try { queue = (JSON.parse(localStorage.getItem(DEMO_KEY) || '[]') || []).map(cleanEntry).filter(Boolean); }
      catch (e) { queue = []; }
      render(); return;
    }
    fetch('control.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var q = j && j.state && j.state.shoutQueue;
        queue = (Array.isArray(q) ? q : []).map(cleanEntry).filter(Boolean);
        render();
      })
      .catch(function () { setMsg('Could not load the queue from control.json — hit Refresh to retry.'); render(); });
  }

  /* ---------- actions ---------- */
  function addEntry() {
    var name = page.querySelector('#so-name').value.trim();
    var message = page.querySelector('#so-msg').value.trim();
    var photo = page.querySelector('#so-photo').value.trim();
    if (!name && !message) { setMsg('Type at least a name or a message first.'); return; }
    if (photo && !/^https?:\/\//i.test(photo) && !/^[a-z0-9._\-/]+$/i.test(photo)) {
      setMsg('Photo needs to be an http(s) URL or a file already on the channel site.'); return;
    }
    queue.push(cleanEntry({ name: name, message: message, photo: photo, status: 'pending' }));
    if (queue.length > 50) queue = queue.slice(-50);
    page.querySelector('#so-name').value = '';
    page.querySelector('#so-msg').value = '';
    page.querySelector('#so-photo').value = '';
    persist(null, 'shout-out added to queue');
  }
  function setStatus(id, status) {
    queue.forEach(function (e) { if (e.id === id) e.status = status; });
    persist(null, 'shout-out ' + status);
  }
  function removeEntry(id) {
    queue = queue.filter(function (e) { return e.id !== id; });
    persist(null, 'shout-out removed');
  }
  function airNow(id) {
    var e = null;
    queue.forEach(function (x) { if (x.id === id) e = x; });
    if (!e) return;
    var secs = Number(page.querySelector('#so-secs').value) || 20;
    var until = Date.now() + secs * 1000;
    e.status = 'aired'; e.airedAt = Date.now();
    var card = { id: e.id, name: e.name, message: e.message, photo: e.photo, until: until };
    persist(function (st) { st.shoutout = card; },
      'shout-out on air: ' + (e.name || 'viewer') + ' (' + secs + 's)');
  }
  function hideNow() {
    persist(function (st) {
      st.shoutout = Object.assign({}, st.shoutout, { until: 0 });
    }, 'shout-out card hidden');
  }

  /* ---------- UI ---------- */
  function rowHTML(e) {
    var thumb = e.photo
      ? '<img src="' + esc(e.photo) + '" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:8px;flex:none" onerror="this.style.display=\'none\'">'
      : '<div style="width:64px;height:64px;border-radius:8px;background:#0a101a;flex:none;display:flex;align-items:center;justify-content:center;color:var(--dim,#93a5ba);font-size:11px">NO PHOTO</div>';
    if (['pending', 'approved', 'rejected', 'aired'].indexOf(e.status) < 0) e.status = 'pending';
    var badgeColor = { pending: '#f5b921', approved: '#2fae57', rejected: '#e03a3a', aired: '#7db4e8' }[e.status];
    var btns = '';
    if (e.status === 'pending') {
      btns += '<button data-act="approve" data-id="' + esc(e.id) + '">Approve</button>' +
              '<button data-act="reject" data-id="' + esc(e.id) + '">Reject</button>';
    }
    if (e.status === 'approved' || e.status === 'aired') {
      btns += '<button class="big" data-act="air" data-id="' + esc(e.id) + '">&#9654; Air Now</button>';
    }
    if (e.status === 'rejected') {
      btns += '<button data-act="approve" data-id="' + esc(e.id) + '">Approve anyway</button>';
    }
    btns += '<button data-act="remove" data-id="' + esc(e.id) + '">Remove</button>';
    return '<div style="display:flex;gap:14px;align-items:center;padding:12px 4px;border-bottom:1px solid var(--edge,#24344a)">' +
      thumb +
      '<div style="flex:1;min-width:0"><b>' + esc(e.name || '(no name)') + '</b> ' +
      '<span style="color:' + badgeColor + ';font-size:12px;font-weight:800;letter-spacing:1px">' + e.status.toUpperCase() + '</span>' +
      '<div style="color:var(--dim,#93a5ba)">' + esc(e.message) + '</div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">' + btns + '</div></div>';
  }
  function render() {
    if (!page) return;
    var box = page.querySelector('#so-list');
    var order = { approved: 0, pending: 1, aired: 2, rejected: 3 };
    var sorted = queue.slice().sort(function (a, b) {
      return (order[a.status] - order[b.status]) || (a.addedAt - b.addedAt);
    });
    box.innerHTML = sorted.length ? sorted.map(rowHTML).join('')
      : '<p class="note">Queue is empty. Viewer shout-outs arrive by email at info@gulfxtv.com — add them above.</p>';
    box.querySelectorAll('button[data-act]').forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.id;
        if (b.dataset.act === 'approve') setStatus(id, 'approved');
        else if (b.dataset.act === 'reject') setStatus(id, 'rejected');
        else if (b.dataset.act === 'air') airNow(id);
        else if (b.dataset.act === 'remove') removeEntry(id);
      };
    });
  }
  function build() {
    page = document.createElement('div');
    page.className = 'tabpage'; page.id = 'tab-shoutouts';
    page.innerHTML =
      '<h3>Viewer shout-out queue</h3>' +
      (hasWriter() ? '' :
        '<p class="note" style="border:1px solid var(--acc,#f5b921);border-radius:8px;padding:10px 12px;margin-bottom:12px">' +
        '<b>Demo mode:</b> no control-room writer on this page, so the queue stays in this browser and Air Now sends nothing. ' +
        'Inside control.html this same tab writes control.json for real.</p>') +
      '<p class="note">Viewers send shout-outs by email (submit page &rarr; info@gulfxtv.com). ' +
      'Add each one here, approve it, then Air Now. Photo is a URL — an emailed photo must be uploaded ' +
      'somewhere with a link first; this tab does not upload files.</p>' +
      '<label>Name (who it is for / from)</label><input id="so-name" maxlength="80" placeholder="Happy birthday, Mawmaw June!">' +
      '<label>Message</label><textarea id="so-msg" rows="3" maxlength="280" placeholder="90 years young and still running Biloxi. Love, the whole family."></textarea>' +
      '<label>Photo URL (optional)</label><input id="so-photo" placeholder="https://... or a file on the channel site">' +
      '<div class="row" style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap">' +
      '<button class="big" id="so-add" style="flex:1">Add to queue</button>' +
      '<select id="so-secs" style="width:auto" title="Seconds on air">' +
      '<option value="15">15s on air</option><option value="20" selected>20s on air</option>' +
      '<option value="30">30s on air</option><option value="45">45s on air</option></select>' +
      '<button id="so-hide">Hide card now</button>' +
      '<button id="so-refresh">Refresh queue</button></div>' +
      '<p class="note" id="so-msgline" style="margin-top:10px"></p>' +
      '<h3>Queue</h3><div id="so-list"></div>';
    msgEl = page.querySelector('#so-msgline');
    page.querySelector('#so-add').onclick = addEntry;
    page.querySelector('#so-hide').onclick = hideNow;
    page.querySelector('#so-refresh').onclick = function () { refresh(); setMsg('Queue refreshed from control.json.'); };

    var tabs = document.querySelector('#dock .tabs');
    var dock = document.getElementById('dock');
    if (tabs && dock) {
      var btn = document.createElement('button');
      btn.textContent = 'Shout-Outs'; btn.dataset.tab = 'shoutouts';
      btn.onclick = function () {
        if (typeof window.tab === 'function') window.tab('shoutouts');
        refresh();
      };
      tabs.appendChild(btn);
      dock.appendChild(page);
    } else {
      var slot = document.getElementById('shoutout-slot') || document.body;
      page.classList.add('on'); page.style.display = 'block';
      slot.appendChild(page);
    }
    refresh();
  }
  function init() { build(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.__shoutQueue = { refresh: refresh, queue: function () { return queue.slice(); } };
})();
