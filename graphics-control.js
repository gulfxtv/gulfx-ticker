/* Coast Beacon — Graphics Studio (CONTROL side)
   Module 12, Luke Dec 12 2026. Load AFTER graphics-shared.js at end of
   <body> in control.html (after relay-control.js if present — every send
   goes through window.writeControl, so the instant-relay wrap applies).
   Injects a "Graphics" tab after GFX. Nothing airs until Send/Take Down.
   State written (additions only):
     state.graphic {mode:'full'|'overlay'|null, ...graphic fields,
                    shownAt, until, durationSec}
     state.graphicsLibrary [{id,name,savedAt,g:{...no photoData...}}]
   Library also persists in localStorage cb_graphics_library WITH photo
   dataURLs; the control.json copy strips dataURLs (URL photos sync,
   uploaded photos stay on this browser — flagged in the list). */
(function (global) {
  'use strict';
  if (!global.CB_GFX) { try { console.warn('[graphics] graphics-shared.js must load first'); } catch (e) {} return; }
  var G = global.CB_GFX;
  var $ = function (id) { return document.getElementById(id); };
  function status(m) { if (typeof global.status === 'function') global.status(m); }
  function send(mut, label) {
    if (typeof global.writeControl !== 'function') { status('writeControl missing — not sent.'); return Promise.resolve(false); }
    return global.writeControl(mut, label);
  }
  G.injectCSS();

  var CSS = [
    '.cbg-grid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:24px;align-items:start}',
    '@media(max-width:900px){.cbg-grid{grid-template-columns:1fr}}',
    '.cbg-tpls{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-top:10px}',
    '.cbg-tpl{padding:0;overflow:hidden;border-radius:10px;text-align:left;background:#0a101a;min-height:0}',
    '.cbg-tpl .thumb{position:relative;width:100%;aspect-ratio:16/9;overflow:hidden;pointer-events:none}',
    '.cbg-tpl .thumb>div{position:absolute;left:0;top:0;transform-origin:0 0}',
    '.cbg-tpl .cap{display:block;padding:8px 10px;font-weight:700;font-size:13.5px}',
    '.cbg-prevwrap{position:relative;width:100%;aspect-ratio:16/9;overflow:hidden;border-radius:12px;',
    ' border:2px solid var(--edge,#24344a);background:#000}',
    '.cbg-prevwrap>div{position:absolute;left:0;top:0;transform-origin:0 0}',
    '.cbg-seg{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}',
    '.cbg-seg button{flex:1;min-width:96px}',
    '.cbg-seg button.on{background:var(--acc,#f5b921);color:#111;font-weight:800;border-color:var(--acc,#f5b921)}',
    '.cbg-brow{display:flex;gap:8px;align-items:center;margin-top:8px}',
    '.cbg-brow input{flex:1;min-width:0}.cbg-brow button{flex:0 0 auto;min-width:44px;padding:10px 8px}',
    '.cbg-send{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px}',
    '.cbg-send .air{background:#c81e1e;color:#fff;border-color:#ff6b6b;font-weight:900;letter-spacing:1px}',
    '.cbg-librow{display:flex;gap:8px;align-items:center;padding:10px 4px;border-bottom:1px solid var(--edge,#24344a);flex-wrap:wrap}',
    '.cbg-librow b{flex:1;min-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.cbg-librow .meta{color:var(--dim,#93a5ba);font-size:12.5px}',
    '.cbg-warn{color:#ffb3ab;font-weight:700}',
    'input[type=color].cbg-color{height:48px;padding:4px}'
  ].join('\n');
  var styleEl = document.createElement('style'); styleEl.id = 'cbg-control-css';
  styleEl.textContent = CSS; document.head.appendChild(styleEl);

  /* ---------------- state ---------------- */
  var cur = G.base();
  try {
    var draft = JSON.parse(localStorage.getItem('cb_graphics_draft') || 'null');
    if (draft) cur = G.normalize(draft);
  } catch (e) {}
  var library = [];
  try { library = JSON.parse(localStorage.getItem('cb_graphics_library') || '[]') || []; } catch (e) {}
  if (!Array.isArray(library)) library = [];
  var onAirUntil = 0, onAirMode = '';

  function saveDraft() { try { localStorage.setItem('cb_graphics_draft', JSON.stringify(cur)); } catch (e) {} }
  function saveLibraryLocal() {
    try { localStorage.setItem('cb_graphics_library', JSON.stringify(library)); return true; }
    catch (e) { return false; }
  }
  function libraryForState() {
    /* strip dataURLs, cap count + total size so control.json stays lean
       (the channel polls it every 10s; relay messages cap ~3.9KB) */
    var out = library.slice(0, 24).map(function (it) {
      var g = G.normalize(it.g); var hadPhoto = !!g.photoData; g.photoData = '';
      return { id: it.id, name: String(it.name || '').slice(0, 80), savedAt: it.savedAt || 0,
               hasLocalPhoto: hadPhoto, g: g };
    });
    while (out.length && JSON.stringify(out).length > 48000) out.pop();
    return out;
  }
  function syncLibrary(label) {
    var payload = libraryForState();
    return send(function (d) {
      d.state = d.state || {};
      d.state.graphicsLibrary = payload;
      d.state.updated = Date.now();
    }, label || 'graphics library');
  }

  /* ---------------- tab HTML ---------------- */
  function logoOptions() {
    return Object.keys(G.LOGOS).map(function (k) {
      return '<option value="' + k + '">' + G.LOGOS[k].label + '</option>';
    }).join('');
  }
  function tabHTML() {
    return '<h3>Graphics studio</h3>' +
    '<p class="note">Build a full-screen graphic or an overlay card. <b>Send to Air</b> covers the whole channel for the time you pick, then rotation resumes. <b>Send as Overlay</b> floats it over the current scene. A severe-weather warning always covers it. Nothing airs until you send.</p>' +
    '<label>Start from a template</label><div class="cbg-tpls" id="cbg-tpls"></div>' +
    '<div class="cbg-grid" style="margin-top:22px"><div>' +
      '<label>Live preview (16:9)</label>' +
      '<div class="cbg-prevwrap" id="cbg-prevwrap"><div id="cbg-prev"></div></div>' +
      '<p class="note" id="cbg-onair" style="margin-top:8px"></p>' +
      '<label>Time on air</label>' +
      '<div class="cbg-seg" id="cbg-dur">' +
        '<button data-dur="10">10s</button><button data-dur="20" class="on">20s</button>' +
        '<button data-dur="30">30s</button><button data-dur="60">60s</button></div>' +
      '<div class="cbg-send">' +
        '<button class="air" id="cbg-air">▶ SEND TO AIR</button>' +
        '<button class="big" id="cbg-overlay">Send as Overlay</button>' +
        '<button id="cbg-down">■ Take Down</button>' +
        '<button id="cbg-png">⬇ Export PNG 1920×1080</button>' +
      '</div>' +
      '<p class="note" style="margin-top:8px">Sends ride the instant relay (about 1–2 seconds). A big uploaded photo may be too large to send — use a photo URL for photos.</p>' +
      '<h3>Library</h3>' +
      '<div class="row"><input id="cbg-libname" placeholder="Name this graphic…" maxlength="80">' +
      '<button class="big" style="flex:0 0 auto" id="cbg-libsave">Save</button></div>' +
      '<div id="cbg-liblist"></div>' +
      '<p class="note" style="margin-top:8px">Library saves on this browser and syncs to control.json (max 24). Uploaded photos stay on this browser only — use a photo URL if it must sync.</p>' +
    '</div><div>' +
      '<label>Kicker (small line on top)</label><input id="cbg-kicker" maxlength="60" placeholder="ANNOUNCEMENT">' +
      '<label>Headline</label><input id="cbg-headline" maxlength="180" placeholder="Your headline">' +
      '<label>Subtext</label><textarea id="cbg-subtext" rows="2" maxlength="320" placeholder="Supporting line…"></textarea>' +
      '<label>Bullet lines (max 6)</label><div id="cbg-bullets"></div>' +
      '<button id="cbg-addbullet" style="margin-top:8px">+ Add bullet</button>' +
      '<label>Background</label>' +
      '<div class="cbg-seg" id="cbg-bgtype">' +
        '<button data-bg="preset">Brand</button><button data-bg="solid">Solid</button>' +
        '<button data-bg="gradient">Gradient</button><button data-bg="photo">Photo</button></div>' +
      '<div id="cbg-bg-preset"><label>Brand background</label><select id="cbg-preset">' +
        '<option value="beacon">Coast Beacon navy/gold</option>' +
        '<option value="viper">Storm Viper</option>' +
        '<option value="gulfx">GulfX TV</option></select></div>' +
      '<div id="cbg-bg-colors" class="row">' +
        '<div><label id="cbg-c1lab">Color</label><input type="color" class="cbg-color" id="cbg-color1"></div>' +
        '<div id="cbg-c2wrap"><label>Second color</label><input type="color" class="cbg-color" id="cbg-color2"></div></div>' +
      '<div id="cbg-bg-photo">' +
        '<label>Photo upload (shrunk to 1600px JPEG automatically)</label>' +
        '<input type="file" id="cbg-photofile" accept="image/*">' +
        '<label>…or photo URL</label><input id="cbg-photourl" placeholder="https://…">' +
        '<div class="row" style="margin-top:8px"><button id="cbg-photoclear">Clear photo</button></div>' +
        '<p class="note" id="cbg-photonote" style="margin-top:6px"></p></div>' +
      '<div class="row"><div><label>Logo</label><select id="cbg-logo">' + logoOptions() + '</select></div>' +
      '<div><label>Logo corner</label><select id="cbg-corner">' +
        '<option value="tr">Top right</option><option value="tl">Top left</option>' +
        '<option value="br">Bottom right</option><option value="bl">Bottom left</option></select></div></div>' +
      '<label>Text size — <span id="cbg-sizelab"></span></label>' +
      '<input type="range" id="cbg-textscale" min="60" max="150" step="5" style="accent-color:var(--acc,#f5b921)">' +
      '<div class="row"><div><label>Text color</label><input type="color" class="cbg-color" id="cbg-textcolor"></div>' +
      '<div><label>Alignment</label><div class="cbg-seg" id="cbg-align" style="margin-top:0">' +
        '<button data-align="left">Left</button><button data-align="center">Center</button>' +
        '<button data-align="right">Right</button></div></div></div>' +
      '<label class="chk"><input type="checkbox" id="cbg-accenton"> Accent bar + kicker color</label>' +
      '<label>Accent color</label><input type="color" class="cbg-color" id="cbg-accentcolor">' +
      '<label>Footer text</label><input id="cbg-footer" maxlength="160" placeholder="Coast Beacon · GulfX TV">' +
      '<label class="chk"><input type="checkbox" id="cbg-qron"> QR code (bottom right)</label>' +
      '<label>QR link</label><input id="cbg-qrurl" placeholder="https://gulfxtv.com">' +
      '<p class="note" id="cbg-qrnote" style="margin-top:6px">QR is generated on the spot — any link up to ~200 characters.</p>' +
    '</div></div>';
  }

  function injectTab() {
    if ($('tab-graphics')) return true;
    var tabs = document.querySelector('.tabs');
    if (!tabs) return false;
    var btn = document.createElement('button');
    btn.dataset.tab = 'graphics'; btn.textContent = 'Graphics';
    btn.onclick = function () { if (typeof global.tab === 'function') global.tab('graphics'); fitPreview(); };
    var gfxBtn = tabs.querySelector('[data-tab="gfx"]');
    if (gfxBtn && gfxBtn.nextSibling) tabs.insertBefore(btn, gfxBtn.nextSibling);
    else tabs.appendChild(btn);
    var page = document.createElement('div');
    page.className = 'tabpage'; page.id = 'tab-graphics';
    page.innerHTML = tabHTML();
    var gfxPage = $('tab-gfx');
    if (gfxPage && gfxPage.parentNode) gfxPage.parentNode.insertBefore(page, gfxPage.nextSibling);
    else (document.querySelector('main') || document.body).appendChild(page);
    wire();
    return true;
  }

  /* ---------------- editor <-> cur ---------------- */
  var duration = 20;
  function fitPreview() {
    var wrap = $('cbg-prevwrap'), inner = $('cbg-prev');
    if (!wrap || !inner) return;
    var w = wrap.clientWidth;
    if (w > 0) inner.style.transform = 'scale(' + (w / 1920) + ')';
    document.querySelectorAll('.cbg-tpl .thumb').forEach(function (th) {
      var d = th.firstChild;
      if (d && th.clientWidth > 0) d.style.transform = 'scale(' + (th.clientWidth / 1920) + ')';
    });
  }
  function refreshPreview() {
    var host = $('cbg-prev');
    if (host) G.render(host, cur);
    fitPreview();
    saveDraft();
    var note = $('cbg-photonote');
    if (note) {
      if (cur.photoData) {
        var kb = Math.round(cur.photoData.length * 0.75 / 1024);
        note.innerHTML = 'Uploaded photo ready (~' + kb + ' KB). ' +
          (cur.photoData.length > G.PHOTO_STATE_CAP
            ? '<span class="cbg-warn">Too big to send to air — it will air on the color background. Use a photo URL instead.</span>'
            : 'It airs via the instant relay.');
      } else if (cur.photoUrl) note.textContent = 'Photo URL set. Cross-origin photos may be dropped from PNG export.';
      else note.textContent = '';
    }
    var qrNote = $('cbg-qrnote');
    if (qrNote && cur.qrOn) {
      qrNote.innerHTML = G.qrMatrix(cur.qrUrl)
        ? 'QR is generated on the spot — any link up to ~200 characters.'
        : '<span class="cbg-warn">That link is too long for a QR code — shorten it.</span>';
    }
  }
  function bulletRows() {
    var box = $('cbg-bullets'); box.innerHTML = '';
    cur.bullets.forEach(function (b, i) {
      var row = document.createElement('div'); row.className = 'cbg-brow';
      var input = document.createElement('input');
      input.value = b; input.maxLength = 160; input.placeholder = 'Bullet ' + (i + 1);
      input.setAttribute('aria-label', 'Bullet ' + (i + 1));
      input.oninput = function () { cur.bullets[i] = input.value; refreshPreview(); };
      var del = document.createElement('button'); del.textContent = '✕'; del.title = 'Remove bullet';
      del.onclick = function () { cur.bullets.splice(i, 1); bulletRows(); refreshPreview(); };
      row.appendChild(input); row.appendChild(del); box.appendChild(row);
    });
    $('cbg-addbullet').disabled = cur.bullets.length >= 6;
  }
  function segSync(id, attr, val) {
    document.querySelectorAll('#' + id + ' button').forEach(function (b) {
      b.classList.toggle('on', b.dataset[attr] === String(val));
    });
  }
  function fillEditor() {
    $('cbg-kicker').value = cur.kicker;
    $('cbg-headline').value = cur.headline;
    $('cbg-subtext').value = cur.subtext;
    $('cbg-preset').value = cur.preset;
    $('cbg-color1').value = cur.color1;
    $('cbg-color2').value = cur.color2;
    $('cbg-photourl').value = cur.photoUrl;
    $('cbg-logo').value = cur.logo;
    $('cbg-corner').value = cur.logoCorner;
    $('cbg-textscale').value = cur.textScale;
    $('cbg-sizelab').textContent = cur.textScale + '%';
    $('cbg-textcolor').value = cur.textColor;
    $('cbg-accenton').checked = cur.accentOn;
    $('cbg-accentcolor').value = cur.accentColor;
    $('cbg-footer').value = cur.footer;
    $('cbg-qron').checked = cur.qrOn;
    $('cbg-qrurl').value = cur.qrUrl;
    segSync('cbg-bgtype', 'bg', cur.bgType);
    segSync('cbg-align', 'align', cur.align);
    $('cbg-bg-preset').style.display = cur.bgType === 'preset' ? '' : 'none';
    $('cbg-bg-colors').style.display = (cur.bgType === 'solid' || cur.bgType === 'gradient') ? '' : 'none';
    $('cbg-c2wrap').style.display = cur.bgType === 'gradient' ? '' : 'none';
    $('cbg-c1lab').textContent = cur.bgType === 'gradient' ? 'First color' : 'Color';
    $('cbg-bg-photo').style.display = cur.bgType === 'photo' ? '' : 'none';
    bulletRows();
    refreshPreview();
  }
  function applyTemplate(id) {
    var t = G.TEMPLATES.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    cur = G.normalize(Object.assign(G.base(), JSON.parse(JSON.stringify(t.g))));
    fillEditor();
    status('Template loaded: ' + t.label + '. Edit it, then Send to Air.');
  }

  /* ---------------- library UI ---------------- */
  function renderLibrary() {
    var box = $('cbg-liblist'); if (!box) return;
    box.innerHTML = '';
    if (!library.length) {
      var p = document.createElement('p'); p.className = 'note';
      p.textContent = 'No saved graphics yet.'; box.appendChild(p); return;
    }
    library.forEach(function (it, i) {
      var row = document.createElement('div'); row.className = 'cbg-librow';
      var b = document.createElement('b'); b.textContent = it.name || 'Untitled';
      row.appendChild(b);
      if (it.g && it.g.photoData) {
        var m = document.createElement('span'); m.className = 'meta';
        m.textContent = 'photo on this browser only'; row.appendChild(m);
      }
      [['Load', function () {
          cur = G.normalize(JSON.parse(JSON.stringify(it.g || {})));
          $('cbg-libname').value = it.name || '';
          fillEditor(); status('Loaded "' + (it.name || 'Untitled') + '".');
        }],
       ['Duplicate', function () {
          library.splice(i + 1, 0, { id: 'g' + Date.now(), name: (it.name || 'Untitled') + ' copy',
            savedAt: Date.now(), g: JSON.parse(JSON.stringify(it.g || {})) });
          library = library.slice(0, 24); saveLibraryLocal(); renderLibrary();
          syncLibrary('graphics library');
        }],
       ['✕', function () {
          library.splice(i, 1); saveLibraryLocal(); renderLibrary();
          syncLibrary('graphics library');
          status('Deleted "' + (it.name || 'Untitled') + '".');
        }]].forEach(function (pair) {
        var btn = document.createElement('button'); btn.textContent = pair[0];
        btn.onclick = pair[1]; row.appendChild(btn);
      });
      box.appendChild(row);
    });
  }
  function saveToLibrary() {
    var name = $('cbg-libname').value.trim() || cur.headline || 'Untitled graphic';
    var existing = library.filter(function (it) { return it.name === name; })[0];
    if (existing) { existing.g = JSON.parse(JSON.stringify(cur)); existing.savedAt = Date.now(); }
    else library.unshift({ id: 'g' + Date.now(), name: name, savedAt: Date.now(),
                           g: JSON.parse(JSON.stringify(cur)) });
    library = library.slice(0, 24);
    var localOk = saveLibraryLocal();
    renderLibrary();
    syncLibrary('graphics library "' + name + '"').then(function (ok) {
      status(localOk
        ? 'Saved "' + name + '"' + (ok && localStorage.getItem('cb_control_token')
            ? ' and synced to control.json.'
            : ' on this browser (syncing to other browsers needs the token).')
        : 'Browser storage is full — "' + name + '" could not be saved locally (photo too big?).');
    });
  }

  /* ---------------- send / take down / export ---------------- */
  function graphicForAir(mode) {
    var g = G.normalize(cur);
    var warn = '';
    /* relay chunk ceiling is ~96KB: a bigger photoData silently never
       airs without a token, despite the old 240KB cap */
    if (g.bgType === 'photo' && cur.photoData && cur.photoData.length > 80000) {
      warn = ' Photo was too big to send instantly, so it airs on the color background — use a photo URL for photos.';
      g.bgType = 'gradient';
    }
    var now = Date.now();
    return { warn: warn, payload: Object.assign({}, g, {
      mode: mode, shownAt: now, durationSec: duration, until: now + duration * 1000
    }) };
  }
  function sendToAir(mode) {
    if (!cur.headline.trim() && !cur.subtext.trim()) { status('Type a headline first.'); return Promise.resolve(false); }
    var built = graphicForAir(mode);
    return send(function (d) {
      d.state = d.state || {};
      d.state.graphic = built.payload;
      d.state.updated = Date.now();
    }, (mode === 'full' ? 'graphic to air' : 'graphic overlay') + ' "' + (cur.headline || 'graphic') + '"')
    .then(function (ok) {
      if (ok) {
        onAirUntil = built.payload.until; onAirMode = mode;
        tickOnAir();
        if (built.warn) status('Sent.' + built.warn);
      }
      return ok;
    });
  }
  function takeDown() {
    return send(function (d) {
      d.state = d.state || {};
      d.state.graphic = { mode: null, visible: false, shownAt: Date.now(), until: 0 };
      d.state.updated = Date.now();
    }, 'graphic take down').then(function (ok) {
      if (ok) { onAirUntil = 0; tickOnAir(); }
      return ok;
    });
  }
  function tickOnAir() {
    var elx = $('cbg-onair'); if (!elx) return;
    var left = Math.round((onAirUntil - Date.now()) / 1000);
    elx.textContent = left > 0
      ? 'On air (' + (onAirMode === 'full' ? 'full-screen' : 'overlay') + ') — about ' + left + 's left, then rotation resumes.'
      : '';
  }
  setInterval(tickOnAir, 1000);
  function exportPNG() {
    status('Rendering PNG…');
    return G.exportPNG(cur).then(function (r) {
      if (!r.blob) { status('PNG export failed.'); return r; }
      var a = document.createElement('a');
      a.href = URL.createObjectURL(r.blob);
      a.download = 'coast-beacon-graphic-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      status('PNG downloaded (1920×1080).' + (r.warnings.length ? ' Note: ' + r.warnings.join('; ') : ''));
      return r;
    });
  }

  /* ---------------- photo upload: downscale before it touches state ------- */
  function handlePhotoFile(file) {
    if (!file) return;
    if (file.size > 12 * 1048576) {
      status('That photo is ' + (file.size / 1048576).toFixed(1) + ' MB — pick one under 12 MB.');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var s = Math.min(1, 1280 / img.naturalWidth, 1280 / img.naturalHeight);
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * s));
        c.height = Math.max(1, Math.round(img.naturalHeight * s));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        cur.photoData = c.toDataURL('image/jpeg', 0.72);
        /* relay chunk ceiling ~96KB: step quality/size down until it fits */
        var q = 0.6;
        while (cur.photoData.length > 80000 && q >= 0.3) {
          cur.photoData = c.toDataURL('image/jpeg', q); q -= 0.15;
        }
        if (cur.photoData.length > 80000) {
          var c2 = document.createElement('canvas');
          c2.width = Math.max(1, Math.round(c.width / 2));
          c2.height = Math.max(1, Math.round(c.height / 2));
          c2.getContext('2d').drawImage(c, 0, 0, c2.width, c2.height);
          cur.photoData = c2.toDataURL('image/jpeg', 0.6);
        }
        cur.photoUrl = ''; $('cbg-photourl').value = '';
        cur.bgType = 'photo'; fillEditor();
        status('Photo ready (~' + Math.round(cur.photoData.length * 0.75 / 1024) + ' KB after shrinking).');
      };
      img.onerror = function () { status('Could not read that image.'); };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    var tplBox = $('cbg-tpls');
    G.TEMPLATES.forEach(function (t) {
      var btn = document.createElement('button'); btn.className = 'cbg-tpl';
      btn.dataset.tpl = t.id;
      var thumb = document.createElement('div'); thumb.className = 'thumb';
      var inner = document.createElement('div');
      G.render(inner, Object.assign(G.base(), JSON.parse(JSON.stringify(t.g))));
      thumb.appendChild(inner);
      var cap = document.createElement('span'); cap.className = 'cap'; cap.textContent = t.label;
      btn.appendChild(thumb); btn.appendChild(cap);
      btn.onclick = function () { applyTemplate(t.id); };
      tplBox.appendChild(btn);
    });
    function bind(id, fn, ev) { $(id).addEventListener(ev || 'input', fn); }
    bind('cbg-kicker', function () { cur.kicker = this.value; refreshPreview(); });
    bind('cbg-headline', function () { cur.headline = this.value; refreshPreview(); });
    bind('cbg-subtext', function () { cur.subtext = this.value; refreshPreview(); });
    bind('cbg-preset', function () { cur.preset = this.value; refreshPreview(); }, 'change');
    bind('cbg-color1', function () { cur.color1 = this.value; refreshPreview(); });
    bind('cbg-color2', function () { cur.color2 = this.value; refreshPreview(); });
    bind('cbg-photourl', function () { cur.photoUrl = this.value.trim(); if (cur.photoUrl) cur.photoData = ''; refreshPreview(); });
    bind('cbg-photofile', function () { handlePhotoFile(this.files && this.files[0]); }, 'change');
    $('cbg-photoclear').onclick = function () {
      cur.photoData = ''; cur.photoUrl = ''; $('cbg-photourl').value = ''; $('cbg-photofile').value = '';
      refreshPreview();
    };
    bind('cbg-logo', function () { cur.logo = this.value; refreshPreview(); }, 'change');
    bind('cbg-corner', function () { cur.logoCorner = this.value; refreshPreview(); }, 'change');
    bind('cbg-textscale', function () {
      cur.textScale = +this.value; $('cbg-sizelab').textContent = cur.textScale + '%'; refreshPreview();
    });
    bind('cbg-textcolor', function () { cur.textColor = this.value; refreshPreview(); });
    bind('cbg-accenton', function () { cur.accentOn = this.checked; refreshPreview(); }, 'change');
    bind('cbg-accentcolor', function () { cur.accentColor = this.value; refreshPreview(); });
    bind('cbg-footer', function () { cur.footer = this.value; refreshPreview(); });
    bind('cbg-qron', function () { cur.qrOn = this.checked; refreshPreview(); }, 'change');
    bind('cbg-qrurl', function () { cur.qrUrl = this.value.trim(); refreshPreview(); });
    document.querySelectorAll('#cbg-bgtype button').forEach(function (b) {
      b.onclick = function () { cur.bgType = b.dataset.bg; fillEditor(); };
    });
    document.querySelectorAll('#cbg-align button').forEach(function (b) {
      b.onclick = function () { cur.align = b.dataset.align; segSync('cbg-align', 'align', cur.align); refreshPreview(); };
    });
    document.querySelectorAll('#cbg-dur button').forEach(function (b) {
      b.onclick = function () { duration = +b.dataset.dur; segSync('cbg-dur', 'dur', duration); };
    });
    $('cbg-addbullet').onclick = function () {
      if (cur.bullets.length < 6) { cur.bullets.push(''); bulletRows(); refreshPreview(); }
    };
    $('cbg-air').onclick = function () { sendToAir('full'); };
    $('cbg-overlay').onclick = function () { sendToAir('overlay'); };
    $('cbg-down').onclick = takeDown;
    $('cbg-png').onclick = exportPNG;
    $('cbg-libsave').onclick = saveToLibrary;
    if (global.ResizeObserver) new ResizeObserver(fitPreview).observe($('cbg-prevwrap'));
    global.addEventListener('resize', fitPreview);
    fillEditor();
    renderLibrary();
    hydrateLibrary();
  }
  function hydrateLibrary() {
    if (library.length) return; /* local wins; fresh browser pulls the synced copy */
    fetch('control.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var lib = j && j.state && j.state.graphicsLibrary;
        if (Array.isArray(lib) && lib.length && !library.length) {
          library = lib.slice(0, 24).map(function (it) {
            return { id: it.id || ('g' + Math.random()), name: it.name || 'Untitled',
                     savedAt: it.savedAt || 0, g: G.normalize(it.g || {}) };
          });
          saveLibraryLocal(); renderLibrary();
        }
      }).catch(function () {});
  }

  if (!injectTab()) {
    var tries = 0;
    var iv = setInterval(function () { if (injectTab() || ++tries > 20) clearInterval(iv); }, 300);
  }
  global.__graphicsControl = {
    _applyTemplate: applyTemplate,
    _get: function () { return JSON.parse(JSON.stringify(cur)); },
    _set: function (g) { cur = G.normalize(g); fillEditor(); },
    _send: sendToAir, _takeDown: takeDown, _exportPNG: exportPNG,
    _library: function () { return JSON.parse(JSON.stringify(library)); },
    _saveToLibrary: saveToLibrary,
    _setDuration: function (s) { duration = s; segSync('cbg-dur', 'dur', s); }
  };
})(window);
