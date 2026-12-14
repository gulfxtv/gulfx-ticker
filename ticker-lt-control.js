/* Coast Beacon — Ticker Editor + Lower Third Templates (CONTROL side)
   Modules 10+11, Luke Dec 12 2026. Load AFTER ticker-lt-templates.js at
   end of <body> in control.html. Injects:
   - a "Ticker" tab (after Lower Third): custom messages add/edit/remove/
     reorder, on/off, mix/replace/auto mode, speed px/s, live crawl preview.
     Sends state.ticker {on,mode,speed,items} via window.writeControl
     (relay-wrapped writeControl works unchanged — same funnel).
   - a template library inside the existing Lower Third tab: 12 templates
     with rendered previews, color swatches, slide/fade/flip, big preview,
     one-tap Show/Hide, save/load/delete custom templates
     (localStorage cb_lt_templates + state.ltTemplates via writeControl).
     Show writes state.lowerThird {templateId,name,title,kicker,color,anim,
     visible,shownAt,hideSec,until,style} — style is the legacy preset so
     an un-updated channel still shows beacon/viper/gulfx/minimal.
   Drafts autosave to localStorage; nothing goes on air until Send/Show. */
(function (global) {
  'use strict';
  if (!global.CB_LT) { try { console.warn('[ticker-lt] templates must load first'); } catch (e) {} return; }
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function status(m) { if (typeof global.status === 'function') global.status(m); }
  function send(mut, label) {
    if (typeof global.writeControl !== 'function') { status('writeControl missing — not sent.'); return Promise.resolve(false); }
    return global.writeControl(mut, label);
  }
  global.CB_LT.injectCSS();

  var CSS = [
    '.cbtick-prev{background:#0b2447;border-top:4px solid #f5b921;border-radius:10px;height:64px;',
    ' display:flex;align-items:stretch;overflow:hidden;margin-top:14px}',
    '.cbtick-tag{background:#f5b921;color:#12233c;font-weight:800;letter-spacing:2px;font-size:15px;',
    ' display:flex;align-items:center;padding:0 16px;white-space:nowrap}',
    '.cbtick-win{flex:1;overflow:hidden;position:relative;display:flex;align-items:center}',
    '.cbtick-track{white-space:nowrap;color:#fff;font-size:19px;position:absolute;will-change:transform}',
    '.cbtick-track b{color:#f5b921}',
    '.cbtick-row{display:flex;gap:8px;align-items:center;margin-top:10px}',
    '.cbtick-row input{flex:1;min-width:0}',
    '.cbtick-row button{flex:0 0 auto;min-width:44px;padding:10px 8px}',
    '.cbtick-seg{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}',
    '.cbtick-seg button{flex:1;min-width:120px}',
    '.cbtick-seg button.on{background:var(--acc,#f5b921);color:#111;font-weight:800;border-color:var(--acc,#f5b921)}',
    '.cbtick-dirty{color:var(--acc,#f5b921);font-weight:700}',
    '.cblt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px;margin-top:12px}',
    '.cblt-cardbtn{text-align:left;padding:0;overflow:hidden;border-radius:12px;background:#0a101a;min-height:0}',
    '.cblt-cardbtn .stage{height:118px;position:relative;overflow:hidden;',
    ' background:linear-gradient(160deg,#1c3a5e,#06101f 75%);display:flex;align-items:flex-end;padding:12px}',
    '.cblt-cardbtn .cap{display:flex;justify-content:space-between;align-items:center;',
    ' padding:9px 12px;font-weight:700;font-size:14px}',
    '.cblt-cardbtn.sel{box-shadow:inset 0 0 0 3px var(--acc,#f5b921)}',
    '.cblt-swatches{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px}',
    '.cblt-swatch{width:52px;height:44px;border-radius:10px;border:2px solid var(--edge,#24344a);',
    ' padding:0;position:relative;overflow:hidden;min-height:44px}',
    '.cblt-swatch i{position:absolute;left:0;top:0;bottom:0;width:10px;display:block}',
    '.cblt-swatch.sel{box-shadow:0 0 0 3px var(--acc,#f5b921)}',
    '#cblt-stage{background:linear-gradient(160deg,#1c3a5e,#06101f 75%);border-radius:12px;',
    ' min-height:190px;position:relative;overflow:hidden;margin-top:14px;display:flex;',
    ' align-items:flex-end;padding:22px}',
    '.cblt-customrow{display:flex;gap:8px;align-items:center;padding:10px 4px;border-bottom:1px solid var(--edge,#24344a)}',
    '.cblt-customrow b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '@media(max-width:760px){.cblt-grid{grid-template-columns:1fr 1fr}.cblt-cardbtn .stage{height:104px}}'
  ].join('\n');
  var styleEl = document.createElement('style'); styleEl.id = 'cbtick-css';
  styleEl.textContent = CSS; document.head.appendChild(styleEl);

  /* ================= TICKER TAB ================= */
  var SAMPLE_AUTO = ['◆ GULFPORT', '🌡 Gulfport 78° · Partly cloudy',
    '📅 Sat, Dec 13 — Coast Christmas Parade · Downtown Gulfport',
    '🚗 I-10 eastbound slow near mile marker 34', '◆ MARKETS', 'S&P 500 ▲ 0.4%'];
  var ticker = { on: true, mode: 'mix', speed: 168, items: [] };
  try {
    var draft = JSON.parse(localStorage.getItem('cb_ticker_draft') || 'null');
    if (draft && Array.isArray(draft.items)) {
      ticker = { on: draft.on !== false,
        mode: ['mix', 'replace', 'auto'].indexOf(draft.mode) >= 0 ? draft.mode : 'mix',
        speed: Math.max(40, Math.min(400, Number(draft.speed) || 168)),
        items: draft.items.filter(function (t) { return typeof t === 'string'; })
          .map(function (t) { return t.slice(0, 240); }).slice(0, 30) };
    }
  } catch (e) {}
  var tickerDirty = false;
  try { tickerDirty = !!(draft && draft._dirty); } catch (e) {}

  function tickerTabHTML() {
    return '<h3>The Pulse ticker editor</h3>' +
    '<p class="note">Your messages in the bottom crawl. <b>Mix</b> drops one of yours after every 8 auto items (weather, events, traffic, markets). <b>Replace</b> runs only yours. <b>Auto only</b> is today\'s crawl. A severe-weather warning always takes the crawl back until it clears.</p>' +
    '<label class="chk"><input type="checkbox" id="cbtick-on"> Ticker on air</label>' +
    '<label>Mode</label><div class="cbtick-seg" id="cbtick-mode">' +
      '<button data-mode="mix">Mix with auto</button><button data-mode="replace">Replace auto</button>' +
      '<button data-mode="auto">Auto only</button></div>' +
    '<label>Crawl speed — <span id="cbtick-speedlab"></span></label>' +
    '<div class="row" style="align-items:center"><input type="range" id="cbtick-speed" min="40" max="400" step="4" style="flex:3;accent-color:var(--acc,#f5b921)">' +
    '<input type="number" id="cbtick-speednum" min="40" max="400" style="flex:1" aria-label="Speed px per second"></div>' +
    '<div class="cbtick-seg"><button data-speed="84">Slow · 84</button>' +
      '<button data-speed="168">Normal · 168</button><button data-speed="252">Fast · 252</button></div>' +
    '<h3>Your messages (<span id="cbtick-count">0</span>/30)</h3>' +
    '<div id="cbtick-list"></div>' +
    '<div class="cbtick-row"><input id="cbtick-new" maxlength="240" placeholder="Type a message, tap Add…">' +
    '<button class="big" id="cbtick-add">Add</button></div>' +
    '<label>Preview (sample auto items shown in Mix/Auto)</label>' +
    '<div class="cbtick-prev" id="cbtick-prev"><div class="cbtick-tag">THE PULSE</div>' +
    '<div class="cbtick-win"><div class="cbtick-track" id="cbtick-track"></div></div></div>' +
    '<p class="note" id="cbtick-note" style="margin-top:8px"></p>' +
    '<button class="big" id="cbtick-send" style="width:100%;margin-top:14px">Send ticker to air</button>';
  }
  function injectTickerTab() {
    if ($('tab-ticker')) return true;
    var tabs = document.querySelector('.tabs'), lower = $('tab-lower');
    if (!tabs || !lower) return false;
    var btn = document.createElement('button');
    btn.dataset.tab = 'ticker'; btn.textContent = 'Ticker';
    btn.onclick = function () { if (typeof global.tab === 'function') global.tab('ticker'); };
    var lowerBtn = tabs.querySelector('[data-tab="lower"]');
    if (lowerBtn && lowerBtn.nextSibling) tabs.insertBefore(btn, lowerBtn.nextSibling);
    else tabs.appendChild(btn);
    var page = document.createElement('div');
    page.className = 'tabpage'; page.id = 'tab-ticker';
    page.innerHTML = tickerTabHTML();
    lower.parentNode.insertBefore(page, lower.nextSibling);
    wireTicker();
    return true;
  }
  function saveDraft() {
    try { localStorage.setItem('cb_ticker_draft',
      JSON.stringify(Object.assign({}, ticker, { _dirty: tickerDirty }))); } catch (e) {}
  }
  function markDirty() {
    tickerDirty = true; saveDraft(); renderTickerList(); startPreview();
    var n = $('cbtick-note');
    if (n) n.innerHTML = '<span class="cbtick-dirty">Unsent changes</span> — tap Send ticker to air.';
  }
  function renderTickerList() {
    var list = $('cbtick-list'); if (!list) return;
    $('cbtick-count').textContent = ticker.items.length;
    $('cbtick-on').checked = !!ticker.on;
    document.querySelectorAll('#cbtick-mode button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.mode === ticker.mode);
    });
    $('cbtick-speed').value = ticker.speed;
    $('cbtick-speednum').value = ticker.speed;
    $('cbtick-speedlab').textContent = ticker.speed + ' px/s (' +
      (ticker.speed / 168).toFixed(2).replace(/0$/, '') + '× normal)';
    list.textContent = '';
    if (!ticker.items.length) {
      var p = document.createElement('p'); p.className = 'note';
      p.textContent = 'No custom messages yet. Add one below — e.g. “🎸 Sound of the Coast — May 15–16, 2027”.';
      list.appendChild(p);
    }
    ticker.items.forEach(function (text, i) {
      var row = document.createElement('div'); row.className = 'cbtick-row';
      var input = document.createElement('input');
      input.value = text; input.maxLength = 240;
      input.setAttribute('aria-label', 'Ticker message ' + (i + 1));
      input.oninput = function () { ticker.items[i] = input.value; tickerDirty = true; saveDraft(); startPreview(); };
      row.appendChild(input);
      [['↑', 'Move up', function () { if (i > 0) { var t = ticker.items[i - 1]; ticker.items[i - 1] = ticker.items[i]; ticker.items[i] = t; markDirty(); } }],
       ['↓', 'Move down', function () { if (i < ticker.items.length - 1) { var t = ticker.items[i + 1]; ticker.items[i + 1] = ticker.items[i]; ticker.items[i] = t; markDirty(); } }],
       ['✕', 'Remove', function () { ticker.items.splice(i, 1); markDirty(); }]]
      .forEach(function (spec) {
        var b = document.createElement('button');
        b.textContent = spec[0]; b.title = spec[1]; b.setAttribute('aria-label', spec[1]);
        b.onclick = spec[2]; row.appendChild(b);
      });
      list.appendChild(row);
    });
  }
  /* preview crawl: same mix logic as channel, sample auto items */
  var prevAnim = null, prevX = 0, prevHalf = 0;
  function previewItems() {
    if (!ticker.on) return null;
    var mine = ticker.items.map(function (t) { return t.trim(); }).filter(Boolean)
      .map(function (t) { return '<b>◆</b> ' + esc(t); });
    if (ticker.mode === 'auto' || !mine.length) return SAMPLE_AUTO.map(esc);
    if (ticker.mode === 'replace') return mine;
    var out = [], ci = 0, auto = SAMPLE_AUTO.map(esc);
    /* sample auto is short: use stride 2 so mixing is visible in preview;
       on air the stride is 8 against the full wire */
    auto.forEach(function (item, i) { out.push(item); if ((i + 1) % 2 === 0) out.push(mine[ci++ % mine.length]); });
    return out;
  }
  function startPreview() {
    var track = $('cbtick-track'), prev = $('cbtick-prev');
    if (!track) return;
    var items = previewItems();
    prev.style.opacity = items === null ? '.35' : '1';
    if (items === null) items = ['<b>◆</b> Ticker off — crawl bar hidden on air (severe warnings still show)'];
    var sep = ' &nbsp;<b>///</b>&nbsp; ';
    var seq = items.map(function (t) { return '<span>' + t + '</span>'; }).join(sep) + sep;
    track.innerHTML = seq;
    var win = track.parentNode.clientWidth || 800, reps = 1;
    while (track.scrollWidth < win && reps < 16) { seq += seq; reps *= 2; track.innerHTML = seq; }
    track.innerHTML = seq + seq;
    prevHalf = track.scrollWidth / 2;
    if (prevHalf) prevX = prevX % prevHalf;
    if (prevAnim) cancelAnimationFrame(prevAnim);
    var last = performance.now();
    (function step(now) {
      now = now || performance.now();
      var dt = Math.min(250, Math.max(0, now - last)); last = now;
      prevX -= ticker.speed * dt / 1000;
      if (prevHalf && prevX <= -prevHalf) prevX += prevHalf;
      track.style.transform = 'translateX(' + prevX + 'px)';
      prevAnim = requestAnimationFrame(step);
    })();
  }
  function wireTicker() {
    $('cbtick-on').onchange = function () { ticker.on = this.checked; markDirty(); };
    document.querySelectorAll('#cbtick-mode button').forEach(function (b) {
      b.onclick = function () { ticker.mode = b.dataset.mode; markDirty(); };
    });
    document.querySelectorAll('[data-speed]').forEach(function (b) {
      b.onclick = function () { ticker.speed = Number(b.dataset.speed); markDirty(); };
    });
    $('cbtick-speed').oninput = function () { ticker.speed = Number(this.value); tickerDirty = true; saveDraft(); renderTickerList(); startPreview(); };
    $('cbtick-speednum').onchange = function () {
      ticker.speed = Math.max(40, Math.min(400, Number(this.value) || 168)); markDirty();
    };
    function add() {
      var v = $('cbtick-new').value.trim();
      if (!v) { status('Type a ticker message first, then Add.'); $('cbtick-new').focus(); return; }
      if (ticker.items.length >= 30) { status('Ticker is full (30 messages). Remove one first.'); return; }
      ticker.items.push(v.slice(0, 240));
      $('cbtick-new').value = '';
      markDirty();
    }
    $('cbtick-add').onclick = add;
    $('cbtick-new').addEventListener('keydown', function (e) { if (e.key === 'Enter') add(); });
    $('cbtick-send').onclick = function () {
      var payload = { on: !!ticker.on, mode: ticker.mode,
        speed: Math.max(40, Math.min(400, Math.round(ticker.speed) || 168)),
        items: ticker.items.map(function (t) { return t.trim().slice(0, 240); }).filter(Boolean).slice(0, 30) };
      ticker.items = payload.items;
      send(function (d) {
        d.state = d.state || {}; d.state.ticker = payload; d.state.updated = Date.now();
      }, 'ticker ' + payload.mode + ' (' + payload.items.length + ' msgs, ' + payload.speed + 'px/s)')
      .then(function (ok) {
        if (ok) { tickerDirty = false;
          try { localStorage.removeItem('cb_ticker_draft'); } catch (e) {}
          renderTickerList(); startPreview();
          $('cbtick-note').textContent = 'Sent. The Pulse picks it up live.'; }
      });
    };
    renderTickerList(); startPreview();
  }

  /* ================= LOWER THIRD LIBRARY ================= */
  var ltSel = { templateId: 'beacon', color: null, anim: 'slide' };
  var customTemplates = [];
  try { customTemplates = JSON.parse(localStorage.getItem('cb_lt_templates') || '[]') || []; }
  catch (e) { customTemplates = []; }
  if (!Array.isArray(customTemplates)) customTemplates = [];
  /* r5: deletion tombstones sync via control.json so a delete on one
     device propagates and a stale device cannot resurrect it */
  var ltTombstones = [];
  try { ltTombstones = JSON.parse(localStorage.getItem('cb_lt_tombstones') || '[]') || []; }
  catch (e) { ltTombstones = []; }
  if (!Array.isArray(ltTombstones)) ltTombstones = [];
  function tombstoned(id) {
    return ltTombstones.some(function (t) { return t && t.id === id; });
  }
  customTemplates = customTemplates.filter(function (t) { return t && !tombstoned(t.id); });

  function ltHTML() {
    return '<h3 style="margin-top:26px">Lower third templates</h3>' +
    '<p class="note">Tap a template, type the name/title, pick a color + animation, Show on air. Save your own versions below the grid.</p>' +
    '<div class="cblt-grid" id="cblt-grid"></div>' +
    '<div class="row"><div><label>Name / headline</label><input id="cblt-name" maxlength="120" placeholder="Luke Gray"></div>' +
    '<div><label>Title / second line</label><input id="cblt-title" maxlength="180" placeholder="GulfX TV"></div></div>' +
    '<label>Kicker (small tag — blank hides it)</label><input id="cblt-kicker" maxlength="60">' +
    '<label>Color</label><div class="cblt-swatches" id="cblt-swatches"></div>' +
    '<div class="row"><div><label>Animation in/out</label><select id="cblt-anim">' +
      '<option value="slide">Slide</option><option value="fade">Fade</option><option value="flip">Flip</option></select></div>' +
    '<div><label>Auto-hide</label><select id="cblt-hide"><option value="5">5 seconds</option>' +
      '<option value="10" selected>10 seconds</option><option value="15">15 seconds</option>' +
      '<option value="30">30 seconds</option><option value="0">Manual (stay up)</option></select></div></div>' +
    '<div id="cblt-stage"><div id="cblt-stage-lt" style="font-size:19px;max-width:94%"></div></div>' +
    '<div class="row" style="margin-top:14px"><button id="cblt-replay">↻ Replay animation</button>' +
    '<button class="big" id="cblt-show">Show on air</button><button id="cblt-hidebtn">Hide</button></div>' +
    '<h3>Your saved templates</h3>' +
    '<div class="cbtick-row"><input id="cblt-savename" maxlength="60" placeholder="Name this template (e.g. Luke — Host)">' +
    '<button id="cblt-save">Save template</button></div>' +
    '<div id="cblt-customlist"></div>' +
    '<p class="note" style="margin-top:8px">Saved templates live in this browser and sync to control.json, so the channel can render them and another browser picks them up.</p>';
  }
  function currentLT(visible) {
    var hideSec = Number(($('cblt-hide') || {}).value || 10);
    var now = Date.now();
    return { templateId: ltSel.templateId,
      name: ($('cblt-name').value || '').trim().slice(0, 120),
      title: ($('cblt-title').value || '').trim().slice(0, 180),
      kicker: ($('cblt-kicker').value || '').trim().slice(0, 60),
      color: ltSel.color, anim: ltSel.anim, visible: !!visible,
      shownAt: now, hideSec: hideSec, until: hideSec > 0 ? now + hideSec * 1000 : 0,
      style: global.CB_LT.LEGACY_BACK[ltSel.templateId] || 'beacon' };
  }
  function renderStage(animate) {
    var host = $('cblt-stage-lt'); if (!host) return;
    var lt = currentLT(false);
    var def = global.CB_LT.resolve(lt.templateId, customTemplates);
    global.CB_LT.render(host, { templateId: lt.templateId,
      name: lt.name || def.sample[0], title: lt.title || def.sample[1],
      kicker: $('cblt-kicker').value, color: lt.color, anim: lt.anim,
      visible: !animate, custom: customTemplates });
    if (animate) requestAnimationFrame(function () {
      requestAnimationFrame(function () { host.classList.add('on'); });
    });
  }
  function renderGrid() {
    var grid = $('cblt-grid'); if (!grid) return;
    grid.textContent = '';
    global.CB_LT.TEMPLATES.forEach(function (def) {
      var btn = document.createElement('button');
      btn.className = 'cblt-cardbtn' + (ltSel.templateId === def.id ? ' sel' : '');
      btn.dataset.template = def.id;
      var stage = document.createElement('div'); stage.className = 'stage';
      var sample = document.createElement('div');
      sample.style.cssText = 'font-size:11.5px;max-width:100%';
      global.CB_LT.render(sample, { templateId: def.id, name: def.sample[0],
        title: def.sample[1], visible: true });
      stage.appendChild(sample);
      var cap = document.createElement('div'); cap.className = 'cap';
      var nm = document.createElement('span'); nm.textContent = def.label;
      var an = document.createElement('span'); an.className = 'note'; an.textContent = def.anim;
      cap.appendChild(nm); cap.appendChild(an);
      btn.appendChild(stage); btn.appendChild(cap);
      btn.onclick = function () { selectTemplate(def.id); };
      grid.appendChild(btn);
    });
  }
  function renderSwatches() {
    var box = $('cblt-swatches'); if (!box) return;
    var def = global.CB_LT.resolve(ltSel.templateId, customTemplates);
    if (!ltSel.color || !def.colors.some(function (c) { return c.id === ltSel.color; })) {
      ltSel.color = (global.CB_LT.pickColor(def, null) || {}).id;
    }
    box.textContent = '';
    def.colors.forEach(function (col) {
      var b = document.createElement('button');
      b.className = 'cblt-swatch' + (ltSel.color === col.id ? ' sel' : '');
      b.title = col.label; b.setAttribute('aria-label', 'Color ' + col.label);
      b.style.background = col.bg;
      var stripe = document.createElement('i'); stripe.style.background = col.accent;
      b.appendChild(stripe);
      b.onclick = function () { ltSel.color = col.id; renderSwatches(); renderStage(false); };
      box.appendChild(b);
    });
  }
  function selectTemplate(id, preset) {
    ltSel.templateId = id;
    var def = global.CB_LT.resolve(id, customTemplates);
    ltSel.anim = (preset && preset.anim) || def.anim || 'slide';
    ltSel.color = (preset && preset.color) || def.defColor || null;
    $('cblt-anim').value = ltSel.anim;
    if (!preset || preset.kicker == null) $('cblt-kicker').value = def.kicker || '';
    else $('cblt-kicker').value = preset.kicker;
    if (preset) {
      if (preset.name != null) $('cblt-name').value = preset.name;
      if (preset.title != null) $('cblt-title').value = preset.title;
    }
    renderGrid(); renderSwatches(); renderStage(true);
  }
  function persistCustom(sync) {
    try { localStorage.setItem('cb_lt_templates', JSON.stringify(customTemplates)); } catch (e) {}
    try { localStorage.setItem('cb_lt_tombstones', JSON.stringify(ltTombstones.slice(-100))); } catch (e) {}
    renderCustomList();
    if (sync) {
      var snapshot = customTemplates.slice(), tombs = ltTombstones.slice(-100);
      send(function (d) {
        d.state = d.state || {}; d.state.ltTemplates = snapshot;
        /* merge tombstones already in control.json, never drop another device's */
        var prev = Array.isArray(d.state.ltTemplateTombstones) ? d.state.ltTemplateTombstones : [];
        var seen = {}, merged = [];
        prev.concat(tombs).forEach(function (t) {
          if (t && t.id && !seen[t.id]) { seen[t.id] = 1; merged.push(t); } });
        d.state.ltTemplateTombstones = merged.slice(-100);
        d.state.ltTemplates = snapshot.filter(function (t) {
          return !merged.some(function (x) { return x.id === t.id; }); });
        d.state.updated = Date.now();
      }, 'save lower-third templates (' + snapshot.length + ')');
    }
  }
  function renderCustomList() {
    var box = $('cblt-customlist'); if (!box) return;
    box.textContent = '';
    if (!customTemplates.length) {
      var p = document.createElement('p'); p.className = 'note';
      p.textContent = 'None saved yet. Style one above and tap Save template.';
      box.appendChild(p); return;
    }
    customTemplates.forEach(function (t, i) {
      var row = document.createElement('div'); row.className = 'cblt-customrow';
      var b = document.createElement('b');
      b.textContent = t.label + '  ·  ' + (global.CB_LT.byId(t.base) || {}).label;
      row.appendChild(b);
      [['Load', function () { selectTemplate(t.id, t); }],
       ['Show', function () { selectTemplate(t.id, t); showLT(); }],
       ['✕', function () { var gone = customTemplates.splice(i, 1)[0];
         if (gone && gone.id) ltTombstones.push({ id: gone.id, at: Date.now() });
         persistCustom(true); }]]
      .forEach(function (spec) {
        var btn = document.createElement('button');
        btn.textContent = spec[0]; btn.onclick = spec[1];
        if (spec[0] === '✕') btn.setAttribute('aria-label', 'Delete ' + t.label);
        row.appendChild(btn);
      });
      box.appendChild(row);
    });
  }
  function showLT() {
    var lt = currentLT(true);
    if (!lt.name && !lt.title) { status('Type a name or headline first.'); return; }
    /* keep classic fields in sync so the old preview/preset stays truthful */
    if ($('ltname')) $('ltname').value = lt.name;
    if ($('lttitle')) $('lttitle').value = lt.title;
    if ($('ltstyle') && global.CB_LT.LEGACY_BACK[lt.templateId]) $('ltstyle').value = lt.style;
    if (typeof global.ltPreview === 'function') global.ltPreview();
    var snapshot = customTemplates.slice(), tombs2 = ltTombstones.slice(-100);
    send(function (d) {
      d.state = d.state || {};
      d.state.lowerThird = lt;
      var prev2 = Array.isArray(d.state.ltTemplateTombstones) ? d.state.ltTemplateTombstones : [];
      var seen2 = {}, merged2 = [];
      prev2.concat(tombs2).forEach(function (t) {
        if (t && t.id && !seen2[t.id]) { seen2[t.id] = 1; merged2.push(t); } });
      d.state.ltTemplateTombstones = merged2.slice(-100);
      d.state.ltTemplates = snapshot.filter(function (t) {
        return !merged2.some(function (x) { return x.id === t.id; }); });
      d.state.updated = Date.now();
    }, 'show lower third "' + (lt.name || lt.title) + '" (' + lt.templateId + ')');
    renderStage(true);
  }
  function injectLT() {
    var page = $('tab-lower');
    if (!page || $('cblt-grid')) return !!page;
    /* fold the classic 4-preset form into a details so the library leads,
       without removing anything the integrator/other modules may poke */
    var classic = document.createElement('details');
    var sum = document.createElement('summary');
    sum.textContent = 'Classic lower third (4 presets)';
    sum.style.cssText = 'cursor:pointer;color:var(--dim,#93a5ba);font-weight:700;padding:6px 0';
    classic.appendChild(sum);
    while (page.firstChild) classic.appendChild(page.firstChild);
    page.appendChild(classic);
    var wrap = document.createElement('div');
    wrap.innerHTML = ltHTML();
    page.appendChild(wrap);
    ['cblt-name', 'cblt-title', 'cblt-kicker'].forEach(function (id) {
      $(id).addEventListener('input', function () { renderStage(false); });
    });
    $('cblt-anim').onchange = function () { ltSel.anim = this.value; renderStage(true); };
    $('cblt-replay').onclick = function () { renderStage(true); };
    $('cblt-show').onclick = showLT;
    $('cblt-hidebtn').onclick = function () {
      send(function (d) {
        d.state = d.state || {};
        d.state.lowerThird = Object.assign({}, d.state.lowerThird, { visible: false });
        d.state.updated = Date.now();
      }, 'hide lower third');
    };
    $('cblt-save').onclick = function () {
      var label = ($('cblt-savename').value || '').trim();
      var lt = currentLT(false);
      if (!label) label = lt.name || 'My template';
      var def = global.CB_LT.resolve(ltSel.templateId, customTemplates);
      customTemplates.push({ id: 'custom-' + Date.now().toString(36),
        label: label.slice(0, 60), base: def.base || def.id,
        color: ltSel.color, anim: ltSel.anim, kicker: lt.kicker,
        name: lt.name, title: lt.title });
      $('cblt-savename').value = '';
      persistCustom(true);
      status('Template "' + label + '" saved.');
    };
    /* seed editor from classic fields if Luke already typed there */
    if ($('ltname') && $('ltname').value) $('cblt-name').value = $('ltname').value;
    if ($('lttitle') && $('lttitle').value) $('cblt-title').value = $('lttitle').value;
    selectTemplate('beacon');
    renderCustomList();
    return true;
  }

  /* pick up on-air ticker + synced templates from published control.json */
  function hydrate() {
    fetch('control.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var st = (j && j.state) || {};
        if (st.ticker && !tickerDirty) { /* sent draft cleared; only unsent edits block sync */
          ticker = { on: st.ticker.on !== false, mode: st.ticker.mode || 'mix',
            speed: Math.max(40, Math.min(400, Number(st.ticker.speed) || 168)),
            items: Array.isArray(st.ticker.items) ? st.ticker.items.slice(0, 30) : [] };
          renderTickerList(); startPreview();
        }
        /* r5: adopt remote tombstones + templates even when this device
           has a local copy (deletion must propagate); union by id,
           remote wins, tombstoned ids always removed */
        var remoteTombs = Array.isArray(st.ltTemplateTombstones) ? st.ltTemplateTombstones : [];
        if (remoteTombs.length) {
          var seenT = {};
          ltTombstones = ltTombstones.concat(remoteTombs).filter(function (t) {
            if (!t || !t.id || seenT[t.id]) return false; seenT[t.id] = 1; return true;
          }).slice(-100);
          try { localStorage.setItem('cb_lt_tombstones', JSON.stringify(ltTombstones)); } catch (e) {}
        }
        if (Array.isArray(st.ltTemplates) || remoteTombs.length) {
          var byId = {};
          customTemplates.forEach(function (t) { if (t && t.id) byId[t.id] = t; });
          (st.ltTemplates || []).forEach(function (t) { if (t && t.id) byId[t.id] = t; });
          customTemplates = Object.keys(byId).map(function (k) { return byId[k]; })
            .filter(function (t) { return !tombstoned(t.id); });
          try { localStorage.setItem('cb_lt_templates', JSON.stringify(customTemplates)); } catch (e) {}
          renderCustomList();
        }
      }).catch(function () {});
  }

  function start() {
    var okT = injectTickerTab(), okL = injectLT();
    if (okT || okL) hydrate();
    return okT && okL;
  }
  if (!start()) {
    document.addEventListener('DOMContentLoaded', start);
  }
  global.__tickerLtControl = { start: start,
    _ticker: function () { return ticker; },
    _custom: function () { return customTemplates; },
    _tombstones: function () { return ltTombstones; },
    _select: selectTemplate };
})(typeof window !== 'undefined' ? window : this);
