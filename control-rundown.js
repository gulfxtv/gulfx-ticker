/* Coast Beacon — control-room rundown builder + replay + sponsor rotation.
 *
 * Loaded by control.html at integration time. This module only BUILDS UI
 * into a host container and writes state through a host save callback;
 * the show itself runs channel-side (channel-rundown.js), so closing
 * this page does not kill a playing rundown.
 *
 * Host contract:
 *   CoastBeaconRundownControl.mount(containerEl, {
 *     save: function (patch, label) -> Promise<boolean>,
 *       // patch is a partial state object, e.g. {rundown:{...}}.
 *       // Host merges it into control.json .state and writes the file
 *       // (control.html: writeControl(d => { d.state = {...d.state, ...patch} }, label)).
 *     scenes:   [{label, sceneId, airport?}, ...]   // optional, defaults below
 *     videos:   [{label, file}, ...]                // optional
 *     sponsors: [{label, value}, ...]               // optional
 *     getState: function () -> current state object // optional; module
 *               // otherwise tracks the last rundown/sponsor it wrote
 *     now:      function () -> epoch ms             // optional (tests)
 *   })
 * Fallback if save is omitted: window.__saveControlState(patch, label).
 *
 * State written (control.json .state): rundown / replay / sponsor.
 * Full schema: rundown-notes.md.
 */
(function (root) {
  'use strict';

  var LS_KEY = 'cb_rundowns_v1';

  var DEFAULT_SCENES = [
    ['Radar', 'scene-radar'], ['Forecast', 'scene-forecast'],
    ['Marine', 'scene-marine'], ['Tides', 'scene-tides'],
    ['Traffic', 'scene-traffic'], ['Cameras', 'scene-cams'],
    ['Flights Board', 'scene-flights'], ['GPT Board', 'scene-gpt'],
    ['Intro v14 — First Video', 'scene-intro'],
    ['Congress', 'scene-congress'], ['NASA', 'scene-nasa'],
    ['NOAA Deep Gulf', 'scene-noaa'], ['Coast Moments', 'scene-coast'],
    ['Happenings', 'scene-happenings'], ['Mardi Gras', 'scene-mardigras'],
    ['Stocks', 'scene-stocks'], ['Sports', 'scene-sports'],
    ['Sponsors', 'scene-sponsor'],
    ['Coast Check AM', 'scene-ccmorning'], ['Coast Check PM', 'scene-ccevening']
  ].map(function (s) { return { label: s[0], sceneId: s[1] }; });

  var AIRPORTS = [
    ['GPT — Gulfport', 'KGPT'], ['MSY — New Orleans', 'KMSY'],
    ['PNS — Pensacola', 'KPNS'], ['Mobile', 'KMOB'],
    ['Destin', 'KVPS'], ['Panama City', 'KECP'],
    ['Baton Rouge', 'KBTR'], ['Jackson', 'KJAN']
  ].map(function (s) { return { label: 'Flight Deck ' + s[0], airport: s[1] }; });

  var DEFAULT_VIDEOS = [
    { label: 'Coast Check AM (video)', file: 'coastcheck-morning.mp4' },
    { label: 'Coast Check PM (video)', file: 'coastcheck-evening.mp4' },
    { label: 'Coast Beacon Intro v14', file: 'coast-beacon-intro-v14-web.mp4' },
    { label: 'Green Owl Ad 1', file: 'green-owl-ad-1.mp4' },
    { label: 'Green Owl Ad 2', file: 'green-owl-ad-2.mp4' }
  ];

  var DEFAULT_SPONSORS = [
    { label: 'Green Owl Services Pest Control', value: 'greenowl' },
    { label: 'The Sound 228', value: 'sound228' },
    { label: 'The Burger Bar', value: 'burgerbar' },
    { label: 'Shirt Shack', value: 'shirtshack' },
    { label: 'GulfX TV (house)', value: 'gulfx' }
  ];

  var TYPES = [
    { value: 'scene', label: 'Scene' },
    { value: 'video', label: 'Video' },
    { value: 'flightdeck-airport', label: 'Flight Deck airport' },
    { value: 'overlay-alert', label: 'Overlay alert' },
    { value: 'countdown', label: 'Countdown' }
  ];

  /* ---- pure helpers (exported for tests) ---- */
  function clampDur(d) { d = Number(d); return isFinite(d) && d > 0 ? Math.round(d) : 20; }
  function totalSec(items) {
    return (items || []).reduce(function (a, it) { return a + clampDur(it.durationSec); }, 0);
  }
  function fmtDur(sec) {
    sec = Math.max(0, Math.round(sec));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) +
           ':' + String(s).padStart(2, '0');
  }
  /* Which item is on at elapsedMs (pause excluded by caller). */
  function indexAt(items, elapsedMs) {
    var acc = 0;
    for (var i = 0; i < (items || []).length; i++) {
      acc += clampDur(items[i].durationSec) * 1000;
      if (elapsedMs < acc) return i;
    }
    return (items || []).length;
  }
  function offsetOfIndex(items, idx) {
    var acc = 0;
    for (var i = 0; i < Math.min(idx, (items || []).length); i++) acc += clampDur(items[i].durationSec) * 1000;
    return acc;
  }
  function sanitizeItem(it) {
    var out = { type: it.type, label: String(it.label || it.type), durationSec: clampDur(it.durationSec) };
    if (it.sceneId) out.sceneId = it.sceneId;
    if (it.videoFile) out.videoFile = it.videoFile;
    if (it.airport) out.airport = it.airport;
    if (it.loop) out.loop = true;
    if (it.text) out.text = String(it.text).slice(0, 200);
    if (it.targetAt) out.targetAt = Number(it.targetAt);
    return out;
  }
  /* Build the state.rundown object for Play. */
  function buildPlayState(name, items, t) {
    return {
      id: 'rd-' + t + '-' + Math.random().toString(36).slice(2, 8),
      name: name || 'Rundown',
      items: items.map(sanitizeItem),
      startedAt: t, status: 'playing',
      skipToIndex: null, skipAt: 0, pausedAt: null, updatedAt: t
    };
  }
  /* Pause/resume/skip/stop transforms. Each returns a NEW rundown object
   * to write as state.rundown. Resume shifts startedAt forward by the
   * paused span — that shift is the contract channel-rundown.js relies on. */
  function pauseState(rd, t) {
    return Object.assign({}, rd, { status: 'paused', pausedAt: t, updatedAt: t });
  }
  function resumeState(rd, t) {
    var pausedAt = Number(rd.pausedAt) || t;
    return Object.assign({}, rd, {
      status: 'playing', pausedAt: null,
      startedAt: (Number(rd.startedAt) || t) + Math.max(0, t - pausedAt),
      updatedAt: t
    });
  }
  function skipState(rd, t) {
    var effNow = rd.status === 'paused' ? (Number(rd.pausedAt) || t) : t;
    var cur = indexAt(rd.items, Math.max(0, effNow - (Number(rd.startedAt) || t)));
    var next = Math.min(cur + 1, rd.items.length);
    var out = Object.assign({}, rd, { skipToIndex: next, skipAt: t, updatedAt: t });
    if (rd.status === 'paused') {
      /* Stay paused, frozen at the top of the next item. */
      out.startedAt = t - offsetOfIndex(rd.items, next);
      out.pausedAt = t;
    }
    return out;
  }
  function stopState(rd, t) {
    return Object.assign({}, rd, { status: 'stopped', pausedAt: null, updatedAt: t });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function mount(container, opts) {
    opts = opts || {};
    var now = opts.now || function () { return Date.now(); };
    var scenes = opts.scenes && opts.scenes.length ? opts.scenes : DEFAULT_SCENES;
    var videos = opts.videos && opts.videos.length ? opts.videos : DEFAULT_VIDEOS;
    var sponsors = opts.sponsors && opts.sponsors.length ? opts.sponsors : DEFAULT_SPONSORS;
    var items = [];
    var live = null; /* last rundown object this panel wrote / knows about */

    function save(patch, label) {
      var fn = opts.save || (root && root.__saveControlState);
      if (typeof fn !== 'function') {
        setStatus('No save callback from host — nothing sent.');
        return Promise.resolve(false);
      }
      return Promise.resolve(fn(patch, label)).catch(function (e) {
        setStatus('Send failed: ' + e.message); return false;
      });
    }
    function knownRundown() {
      if (typeof opts.getState === 'function') {
        try {
          var st = opts.getState() || {};
          if (st.rundown && st.rundown.items) return st.rundown;
        } catch (e) {}
      }
      return live;
    }

    container.innerHTML =
      '<div class="cb-rundown">' +
      '<style>' +
      '.cb-rundown{font-size:14px}.cb-rundown label{display:block;margin:8px 0 3px;' +
      'font-size:11px;letter-spacing:1px;text-transform:uppercase;opacity:.75}' +
      '.cb-rundown select,.cb-rundown input{width:100%;box-sizing:border-box;padding:7px;' +
      'border-radius:3px;border:1px solid #454d59;background:#22272f;color:#e8ecf1}' +
      '.cb-rundown .row{display:flex;gap:8px}.cb-rundown .row>*{flex:1}' +
      '.cb-rundown button{padding:8px 10px;border-radius:3px;border:1px solid #454d59;' +
      'background:#2c333d;color:#e8ecf1;cursor:pointer}' +
      '.cb-rundown button.big{background:#b8860b;border-color:#b8860b;color:#111;font-weight:700}' +
      '.cb-rundown .item{display:flex;align-items:center;gap:6px;padding:6px 4px;' +
      'border-bottom:1px solid #343a43}.cb-rundown .item b{flex:1;font-weight:600;' +
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.cb-rundown .item input{width:64px;flex:none}.cb-rundown .item button{padding:4px 8px}' +
      '.cb-rundown .note{font-size:12px;opacity:.75;margin-top:6px}' +
      '.cb-rundown h3{margin:14px 0 4px;font-size:13px;letter-spacing:1px;text-transform:uppercase}' +
      '</style>' +

      '<h3>Rundown / Playlist</h3>' +
      '<label>Item type</label><select data-r="type">' +
        TYPES.map(function (t) { return '<option value="' + t.value + '">' + t.label + '</option>'; }).join('') +
      '</select>' +
      '<label>Source</label><select data-r="source"></select>' +
      '<div data-r="customwrap" style="display:none"><label>Custom file / alert text</label>' +
      '<input data-r="custom" placeholder="video-file.mp4 or alert text"></div>' +
      '<div class="row"><div><label>Duration (sec)</label>' +
      '<input data-r="dur" type="number" min="3" max="3600" value="30"></div>' +
      '<div style="align-self:end"><button data-r="add" style="width:100%">+ Add item</button></div></div>' +
      '<div data-r="list"></div>' +
      '<p class="note" data-r="total">0 items · total 0:00</p>' +
      '<label>Rundown name</label><input data-r="name" placeholder="Morning block">' +
      '<div class="row" style="margin-top:8px"><button data-r="saveList">Save rundown</button>' +
      '<select data-r="saved"><option value="">Load saved…</option></select>' +
      '<button data-r="delSaved">Delete</button></div>' +
      '<div class="row" style="margin-top:10px">' +
      '<button class="big" data-r="play">&#9654; Play Rundown</button>' +
      '<button data-r="skip">Skip / Next &#9197;</button></div>' +
      '<div class="row" style="margin-top:8px">' +
      '<button data-r="pause">&#10073;&#10073; Pause</button>' +
      '<button data-r="stop">&#9632; Stop</button></div>' +
      '<p class="note">Runs channel-side from timestamps — closing this page ' +
      'does not stop the show. Severe-weather warnings and a live Congress ' +
      'floor still break in and freeze the rundown clock.</p>' +

      '<h3>Instant Replay</h3>' +
      '<div class="row"><button data-r="replayRestart">&#8634; Replay from start</button>' +
      '<button data-r="replayBack30">&#8634; Back 30 sec</button></div>' +
      '<p class="note">Video only. Live scenes (radar, cameras, Congress) ' +
      'have no buffer and cannot replay.</p>' +

      '<h3>Sponsor Rotation</h3>' +
      '<label>Next sponsor</label><select data-r="sponsor">' +
        sponsors.map(function (s) {
          return '<option value="' + esc(s.value) + '">' + esc(s.label) + '</option>';
        }).join('') +
      '</select>' +
      '<label>Interval (minutes, 0 = manual only)</label>' +
      '<input data-r="interval" type="number" min="0" max="240" value="15">' +
      '<div class="row" style="margin-top:8px"><button data-r="sponsorApply">Apply rotation</button>' +
      '<button class="big" data-r="sponsorForce">Force sponsor now</button></div>' +
      '<p class="note">Interval sponsors wait for a gap between rundown ' +
      'items/shows; Force Now airs immediately.</p>' +
      '<p class="note" data-r="status"></p>' +
      '</div>';

    function q(name) { return container.querySelector('[data-r="' + name + '"]'); }
    function setStatus(msg) { var el = q('status'); if (el) el.textContent = msg; }

    function sourceOptions() {
      var type = q('type').value;
      var sel = q('source');
      var list = [];
      if (type === 'scene') list = scenes.map(function (s) {
        return { label: s.label, sceneId: s.sceneId, airport: s.airport || null };
      });
      else if (type === 'video') list = videos.map(function (v) {
        return { label: v.label, videoFile: v.file };
      }).concat([{ label: 'Custom file…', videoFile: '__custom__' }]);
      else if (type === 'flightdeck-airport') list = AIRPORTS.map(function (a) {
        return { label: a.label, airport: a.airport, sceneId: 'scene-flightdeck' };
      });
      else if (type === 'overlay-alert') list = [{ label: 'Alert overlay (custom text)', text: '' }];
      else if (type === 'countdown') list = [{ label: 'Countdown scene', sceneId: 'scene-countdown' }];
      sel.innerHTML = list.map(function (o, i) {
        return '<option value="' + i + '">' + esc(o.label) + '</option>';
      }).join('');
      sel._options = list;
      syncCustom();
    }
    function syncCustom() {
      var type = q('type').value;
      var sel = q('source');
      var opt = sel._options && sel._options[Number(sel.value)];
      var show = type === 'overlay-alert' || (opt && opt.videoFile === '__custom__');
      q('customwrap').style.display = show ? '' : 'none';
    }

    function renderList() {
      var list = q('list');
      list.innerHTML = items.map(function (it, i) {
        return '<div class="item"><span>' + (i + 1) + '.</span><b title="' +
          esc(it.type) + '">' + esc(it.label) + '</b>' +
          '<input type="number" min="3" max="3600" value="' + clampDur(it.durationSec) +
          '" data-dur="' + i + '" title="seconds">' +
          '<button data-up="' + i + '" title="Move up">&#9650;</button>' +
          '<button data-down="' + i + '" title="Move down">&#9660;</button>' +
          '<button data-del="' + i + '" title="Delete">&#10005;</button></div>';
      }).join('') || '<p class="note">No items yet — add scenes/videos above.</p>';
      q('total').textContent = items.length + ' item' + (items.length === 1 ? '' : 's') +
        ' · total runtime ' + fmtDur(totalSec(items));
      list.querySelectorAll('[data-up]').forEach(function (b) {
        b.onclick = function () { move(Number(b.dataset.up), -1); };
      });
      list.querySelectorAll('[data-down]').forEach(function (b) {
        b.onclick = function () { move(Number(b.dataset.down), 1); };
      });
      list.querySelectorAll('[data-del]').forEach(function (b) {
        b.onclick = function () { items.splice(Number(b.dataset.del), 1); renderList(); };
      });
      list.querySelectorAll('[data-dur]').forEach(function (inp) {
        inp.onchange = function () {
          items[Number(inp.dataset.dur)].durationSec = clampDur(inp.value);
          renderList();
        };
      });
    }
    function move(i, dir) {
      var j = i + dir;
      if (j < 0 || j >= items.length) return;
      var tmp = items[i]; items[i] = items[j]; items[j] = tmp;
      renderList();
    }

    /* saved rundowns (this browser only) */
    function loadSaved() {
      try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); }
      catch (e) { return {}; }
    }
    function refreshSaved() {
      var all = loadSaved();
      q('saved').innerHTML = '<option value="">Load saved…</option>' +
        Object.keys(all).sort().map(function (n) {
          return '<option value="' + esc(n) + '">' + esc(n) + ' (' +
                 (all[n].items || []).length + ' items)</option>';
        }).join('');
    }

    q('type').onchange = sourceOptions;
    q('source').onchange = syncCustom;
    q('add').onclick = function () {
      var type = q('type').value;
      var opt = q('source')._options[Number(q('source').value)] || {};
      var custom = q('custom').value.trim();
      var item = { type: type, label: opt.label || type, durationSec: clampDur(q('dur').value) };
      if (type === 'scene') { item.sceneId = opt.sceneId; if (opt.airport) item.airport = opt.airport; }
      if (type === 'flightdeck-airport') { item.sceneId = 'scene-flightdeck'; item.airport = opt.airport; }
      if (type === 'video') {
        item.videoFile = opt.videoFile === '__custom__' ? custom : opt.videoFile;
        if (!item.videoFile) { setStatus('Type the custom video filename first.'); return; }
        if (opt.videoFile === '__custom__') item.label = custom;
      }
      if (type === 'overlay-alert') { item.text = custom; item.label = custom ? 'Alert: ' + custom : 'Alert overlay'; }
      if (type === 'countdown') item.sceneId = 'scene-countdown';
      items.push(sanitizeItem(item));
      renderList();
      setStatus('Added: ' + item.label);
    };

    q('saveList').onclick = function () {
      var name = q('name').value.trim();
      if (!name) { setStatus('Name the rundown first.'); return; }
      if (!items.length) { setStatus('Add at least one item first.'); return; }
      var all = loadSaved();
      all[name] = { name: name, items: items.map(sanitizeItem), savedAt: now() };
      try { localStorage.setItem(LS_KEY, JSON.stringify(all)); } catch (e) {}
      refreshSaved();
      setStatus('Saved "' + name + '" in this browser.');
    };
    q('saved').onchange = function () {
      var name = q('saved').value;
      if (!name) return;
      var rec = loadSaved()[name];
      if (!rec) return;
      items = (rec.items || []).map(sanitizeItem);
      q('name').value = name;
      renderList();
      setStatus('Loaded "' + name + '".');
    };
    q('delSaved').onclick = function () {
      var name = q('saved').value || q('name').value.trim();
      var all = loadSaved();
      if (!name || !all[name]) { setStatus('Pick a saved rundown to delete.'); return; }
      delete all[name];
      try { localStorage.setItem(LS_KEY, JSON.stringify(all)); } catch (e) {}
      refreshSaved();
      setStatus('Deleted saved "' + name + '".');
    };

    q('play').onclick = function () {
      if (!items.length) { setStatus('Add at least one item first.'); return; }
      live = buildPlayState(q('name').value.trim() || 'Rundown', items, now());
      save({ rundown: live }, 'play rundown ' + live.name).then(function (ok) {
        setStatus(ok ? 'Rundown sent — starts on air in about 1–2 seconds via relay. ' +
                       'Total ' + fmtDur(totalSec(items)) + '.'
                     : 'Rundown not sent.');
        syncPauseBtn();
      });
    };
    q('skip').onclick = function () {
      var rd = knownRundown();
      if (!rd) { setStatus('No rundown playing (from this panel).'); return; }
      live = skipState(rd, now());
      save({ rundown: live }, 'rundown skip to item ' + (live.skipToIndex + 1))
        .then(function (ok) { setStatus(ok ? 'Skip sent.' : 'Skip not sent.'); });
    };
    function syncPauseBtn() {
      var rd = knownRundown();
      q('pause').innerHTML = rd && rd.status === 'paused'
        ? '&#9654; Resume' : '&#10073;&#10073; Pause';
    }
    q('pause').onclick = function () {
      var rd = knownRundown();
      if (!rd) { setStatus('No rundown playing (from this panel).'); return; }
      live = rd.status === 'paused' ? resumeState(rd, now()) : pauseState(rd, now());
      save({ rundown: live }, 'rundown ' + live.status).then(function (ok) {
        setStatus(ok ? 'Rundown ' + live.status + '.' : 'Not sent.');
        syncPauseBtn();
      });
    };
    q('stop').onclick = function () {
      var rd = knownRundown();
      if (!rd) { setStatus('No rundown playing (from this panel).'); return; }
      live = stopState(rd, now());
      save({ rundown: live }, 'rundown stop').then(function (ok) {
        setStatus(ok ? 'Stop sent — channel returns to rotation.' : 'Stop not sent.');
        syncPauseBtn();
      });
    };

    function replay(mode) {
      var t = now();
      save({ replay: { at: t, mode: mode } }, 'replay ' + mode)
        .then(function (ok) {
          setStatus(ok ? 'Replay (' + mode + ') sent. Video only — live scenes cannot replay.'
                       : 'Replay not sent.');
        });
    }
    q('replayRestart').onclick = function () { replay('restart'); };
    q('replayBack30').onclick = function () { replay('back30'); };

    function sponsorPatch(force) {
      var t = now();
      var sp = {
        next: q('sponsor').value,
        intervalMin: Math.max(0, Number(q('interval').value) || 0),
        forceAt: force ? t : 0,
        updatedAt: t
      };
      save({ sponsor: sp }, force ? 'force sponsor ' + sp.next : 'sponsor rotation')
        .then(function (ok) {
          setStatus(ok ? (force ? 'Sponsor forced: ' + sp.next + '.'
                                : 'Rotation set: ' + sp.next + ' every ' +
                                  sp.intervalMin + ' min.')
                       : 'Sponsor update not sent.');
        });
    }
    q('sponsorApply').onclick = function () { sponsorPatch(false); };
    q('sponsorForce').onclick = function () { sponsorPatch(true); };

    sourceOptions();
    renderList();
    refreshSaved();

    return {
      getItems: function () { return items.map(sanitizeItem); },
      setItems: function (list) { items = (list || []).map(sanitizeItem); renderList(); },
      getLive: function () { return live; }
    };
  }

  var exported = {
    mount: mount,
    totalSec: totalSec, fmtDur: fmtDur, indexAt: indexAt,
    offsetOfIndex: offsetOfIndex, sanitizeItem: sanitizeItem,
    buildPlayState: buildPlayState, pauseState: pauseState,
    resumeState: resumeState, skipState: skipState, stopState: stopState,
    DEFAULT_SCENES: DEFAULT_SCENES, AIRPORTS: AIRPORTS,
    DEFAULT_VIDEOS: DEFAULT_VIDEOS, DEFAULT_SPONSORS: DEFAULT_SPONSORS
  };
  if (root) root.CoastBeaconRundownControl = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
