/* =====================================================================
   COAST BEACON CONTROL ROOM — TEST PANEL  [standalone]
   Luke, Dec 12 2026: "test the Stream Deck + camera/guest before
   a show, from one tab, with honest readouts."

   Load in control.html AFTER the main inline script:
     <script src="control-tests.js"></script>
   Auto-adds a "Tests" tab to the dock (existing tab() switcher).
   No dock = mounts into #tests-slot or end of <body>. Or:
     CoastBeaconTests.mount(el, { getPeerConnection: fn })  // optional
     CoastBeaconTests.start()                               // tab version

   ------------------------------------------------------------------
   A) STREAM DECK TEST
   What control.html exposes (checked Dec 12 2026): the functions
   deckActions(page), drawDeck(), connectDeck(), deckPage() and
   window.__sdTest { jpegPackets, bmpPackets, bmpBytes, keyImage,
   deckActions, DECK_MODELS }. The live device handle itself
   (`deck` / `deckModel`) is a `let` inside the inline script and
   is NOT reachable from a module. So this panel:
     - reuses __sdTest's key-image + packet code when present
       (falls back to its own identical encoders standalone),
     - reads the real per-page key maps from deckActions(0..3)
       (relay's MUTE key included if relay is loaded),
     - opens its OWN WebHID handle (vendor 0x0fd9 picker, or an
       already-granted device via navigator.hid.getDevices())
       to light keys and log presses.
   WARNING, plainly (also in the UI): if the deck is ALREADY
   connected in the Stream Deck tab, that tab's press listener is
   still live — pressing keys during this test will ALSO fire the
   real actions (TAKE, cues, ...). This panel cannot switch that
   listener off. Cleanest test: run this panel BEFORE connecting
   in the Stream Deck tab. After lighting test colors, "Restore
   normal page" calls drawDeck() — that only repaints if the deck
   is connected in the Stream Deck tab; otherwise connect there
   and it paints the normal page on connect.
   Protocol errors are shown per key, never swallowed. No
   brightness command is sent (feature-report format differs by
   model and is untested on Luke's hardware — not guessed at).

   B) CAMERA / GUEST GUIDED TEST
   The call itself lives in camera.html / guest.html (manual
   CB1 code exchange, no signaling server). Those pages expose
   window.__cb { pc, connected, ... }; in the control room the
   receiver preview iframe (#campvw, Camera tab) is same-origin,
   so this panel reads its peer connection directly when loaded:
   signaling / ICE / connection state + local/remote media tracks.
   It also listens for the receiver's postMessage events
   ({source:'cb-camera', event, state, kind} — codes in those
   messages are deliberately never read or logged).
   Plus its own getUserMedia preview test (this browser's camera
   + mic level) so a dead camera is found before a guest is.
   Checklist state persists in localStorage cb_tests_checklist_v1.
   Same-Wi-Fi note is in the checklist: direct peer-to-peer, STUN
   only, no TURN relay — strict firewalls / some cell carriers
   will not connect, and no panel can fix that from here.

   This module writes NOTHING to control.json and sends nothing
   to air. It is readouts + local device tests only.
   ===================================================================== */
(function (global) {
  'use strict';

  var CHECK_KEY = 'cb_tests_checklist_v1';
  var PAGE_NAMES = ['Page 1 Scenes', 'Page 2 GFX', 'Page 3 Cues', 'Page 4 Add-All'];
  var KEY_COLORS = ['#a02020', '#1d7a3a', '#2050a0', '#f5b921', '#7a2ea0',
                    '#0e7c86', '#c25e10', '#2fae57', '#b03060', '#3a6ea5'];

  /* Fallback model table = control.html's DECK_MODELS, used only
     when window.__sdTest is absent (standalone page). */
  var FALLBACK_MODELS = {
    0x0063: { name: 'Stream Deck Mini', keys: 6, cols: 3, size: 80, fmt: 'bmp' },
    0x0060: { name: 'Stream Deck', keys: 15, cols: 5, size: 72, fmt: 'bmp' },
    0x0080: { name: 'Stream Deck MK.2', keys: 15, cols: 5, size: 72, fmt: 'jpeg' },
    0x006c: { name: 'Stream Deck XL', keys: 32, cols: 8, size: 96, fmt: 'jpeg' },
    0x00a5: { name: 'Stream Deck MK.2', keys: 15, cols: 5, size: 72, fmt: 'jpeg' }
  };

  /* ---------- pure helpers (exported for node smoke tests) ---------- */

  function modelFor(productId, productName, models) {
    var t = models || FALLBACK_MODELS;
    return t[productId] ||
      { name: productName || 'Stream Deck (unknown model)', keys: 15, cols: 5, size: 72, fmt: 'jpeg' };
  }

  /* Input report -> key states. Same offset rule as control.html:
     states sit after a small header, so take the last `keys` bytes. */
  function parseInputReport(bytes, keys) {
    var d = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (!keys || d.length < keys) return null;
    var off = d.length - keys;
    var out = [];
    for (var i = 0; i < keys; i++) out.push(d[off + i] ? 1 : 0);
    return out;
  }

  /* Fallback packet encoders — byte-identical to control.html's,
     used only when __sdTest is not on the page. */
  function jpegPackets(key, bytes) {
    var pkts = [], page = 0, off = 0;
    while (off < bytes.length) {
      var chunk = bytes.subarray(off, off + 1016);
      var last = (off + chunk.length >= bytes.length) ? 1 : 0;
      var pkt = new Uint8Array(8 + chunk.length);
      pkt[0] = 7; pkt[1] = key; pkt[2] = last;
      pkt[3] = chunk.length & 0xff; pkt[4] = (chunk.length >> 8) & 0xff;
      pkt[5] = page & 0xff; pkt[6] = (page >> 8) & 0xff; pkt[7] = 0;
      pkt.set(chunk, 8); pkts.push(pkt); off += chunk.length; page++;
    }
    return pkts;
  }
  function bmpPackets(key, bytes) {
    var pkts = [], off = 0;
    while (off < bytes.length) {
      var chunk = bytes.subarray(off, off + 1008);
      var pkt = new Uint8Array(16 + chunk.length);
      pkt[0] = 2; pkt[1] = 1; pkt[5] = key + 1;
      pkt.set(chunk, 16); pkts.push(pkt); off += chunk.length;
    }
    return pkts;
  }

  var CHECKLIST = [
    ['wifi', 'Guest/camera on the SAME Wi-Fi as the studio if at all possible. ' +
      'This is a direct peer-to-peer call (STUN only, no relay server): strict firewalls and some ' +
      'cell carriers simply will not connect. If it fails, try Wi-Fi or a different network — ' +
      'that is a network limit, not a button you missed.'],
    ['localcam', 'Local camera test below passes: preview shows, mic level moves when you talk.'],
    ['receiver', 'Receiver is open in the page that will AIR: OBS Browser Source ' +
      '(camera.html?mode=receive) via OBS Interact, or the channel receiver. ' +
      'A code exchanged in a test preview does NOT transfer to the channel.'],
    ['guestlink', 'Guest has the guest link (guest.html) and has started their camera + mic ' +
      '(browser permission allowed).'],
    ['offer', 'Guest created their code (starts with CB1) and sent it to the studio.'],
    ['answer', 'Code pasted into the AIRING receiver; reply code sent back to the guest.'],
    ['connected', 'Guest pasted the reply code; readout below shows connection = connected ' +
      'and a remote video track. Codes are one-time — a fresh code for every new session.'],
    ['onair', 'Camera tab: guest name typed, Show on air tapped, guest seen/heard on program ' +
      '(allow 30-90s, or instant via relay). Mute/unmute checked.'],
    ['teardown', 'Hide tapped after the segment; Reset receiver if the next guest needs a clean slate.']
  ];

  /* ---------- module ---------- */
  var started = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function lsGet(k) { try { return global.localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); } catch (e) {} }

  function mount(container, opts) {
    opts = opts || {};
    var doc = global.document;
    if (!doc || !container) return null;

    var page;
    /* deck state */
    var deckDev = null, deckModel = null, deckPrev = [], pressCounts = {};
    var deckLog = [], mapPage = 0;
    /* camera state */
    var localStream = null, actx = null, analyser = null, levelTimer = null;
    var camEvents = [];
    var checks = {};
    try { checks = JSON.parse(lsGet(CHECK_KEY) || '{}') || {}; } catch (e) { checks = {}; }

    function $(sel) { return page.querySelector(sel); }
    function sdTest() { return global.__sdTest || null; }
    function deckActionsFn() {
      if (typeof global.deckActions === 'function') return global.deckActions;
      var t = sdTest();
      return (t && typeof t.deckActions === 'function') ? t.deckActions : null;
    }

    /* ================= A) STREAM DECK ================= */
    function deckStatus(m, isErr) {
      var el = $('#cbt-deck-status');
      if (el) { el.textContent = m; el.style.color = isErr ? '#e03a3a' : ''; }
    }
    function logDeck(m) {
      deckLog.unshift(new Date().toLocaleTimeString() + '  ' + m);
      deckLog = deckLog.slice(0, 40);
      var el = $('#cbt-deck-log');
      if (el) el.innerHTML = deckLog.map(function (l) {
        return '<div style="padding:4px 0;border-bottom:1px solid var(--edge,#24344a)">' + esc(l) + '</div>';
      }).join('') || '<p class="note">No presses yet.</p>';
    }
    function keyLabels(p) {
      var fn = deckActionsFn();
      if (!fn) return null;
      try {
        return (fn(p) || []).map(function (a) {
          return a ? String(a.label || '(unlabeled)') : '';
        });
      } catch (e) { return null; }
    }
    function renderKeyMap() {
      var box = $('#cbt-keymap');
      if (!box) return;
      var any = false;
      var html = PAGE_NAMES.map(function (name, p) {
        var labels = keyLabels(p);
        if (!labels) return '';
        any = true;
        var keys = deckModel ? deckModel.keys : 15;
        var cells = [];
        for (var i = 0; i < keys; i++) {
          var lab = labels[i] || '—';
          var pressed = pressCounts[i] ? ' ×' + pressCounts[i] : '';
          cells.push('<div data-keycell="' + i + '" style="border:1px solid var(--edge,#24344a);' +
            'border-radius:8px;padding:8px 4px;text-align:center;font-size:12px;min-height:34px">' +
            '<b>' + (i + 1) + '</b><br>' + esc(lab) + esc(pressed) + '</div>');
        }
        return '<h4 style="margin:14px 0 6px">' + esc(name) +
          (p === mapPage ? ' <span style="color:#2fae57">(press log maps to this page)</span>' : '') + '</h4>' +
          '<div style="display:grid;grid-template-columns:repeat(' + (deckModel ? deckModel.cols : 5) +
          ',1fr);gap:6px">' + cells.join('') + '</div>';
      }).join('');
      box.innerHTML = any ? html
        : '<p class="note">Key maps not available: deckActions() is not exposed on this page ' +
          '(standalone). Inside control.html the four real pages list here.</p>';
      /* page selector buttons */
      PAGE_NAMES.forEach(function (name, p) {
        var b = $('#cbt-mappage-' + p);
        if (b) b.style.outline = p === mapPage ? '2px solid #f5b921' : '';
      });
    }
    function flashCell(i) {
      var cells = page.querySelectorAll('[data-keycell="' + i + '"]');
      cells.forEach(function (c) {
        c.style.background = '#f5b921'; c.style.color = '#111';
        setTimeout(function () { c.style.background = ''; c.style.color = ''; }, 350);
      });
    }
    function onDeckReport(e) {
      if (!deckModel) return;
      var bytes;
      try { bytes = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength); }
      catch (err) { logDeck('Input report unreadable: ' + err.message); return; }
      if (e.reportId !== undefined && e.reportId !== 1) {
        logDeck('Input report id ' + e.reportId + ' (' + bytes.length + ' bytes) — not a key report, ignored.');
        return;
      }
      var states = parseInputReport(bytes, deckModel.keys);
      if (!states) {
        logDeck('PROTOCOL: input report too short (' + bytes.length + ' bytes for ' +
          deckModel.keys + ' keys) — cannot map presses on this model.');
        return;
      }
      var labels = keyLabels(mapPage) || [];
      states.forEach(function (v, i) {
        if (v && !deckPrev[i]) {
          pressCounts[i] = (pressCounts[i] || 0) + 1;
          var last = $('#cbt-deck-last');
          if (last) last.textContent = 'Key ' + (i + 1) + ' (index ' + i + ')' +
            (labels[i] ? ' — ' + PAGE_NAMES[mapPage] + ': ' + labels[i] : '') + ' DOWN';
          logDeck('Key ' + (i + 1) + ' (index ' + i + ')' +
            (labels[i] ? ' [' + labels[i] + ']' : '') + ' down');
          renderKeyMapCounts();
          flashCell(i);
        } else if (!v && deckPrev[i]) {
          logDeck('Key ' + (i + 1) + ' (index ' + i + ') up');
        }
        deckPrev[i] = v;
      });
    }
    function renderKeyMapCounts() { renderKeyMap(); }

    function attachDeck(dev, how) {
      var t = sdTest();
      deckDev = dev;
      deckModel = modelFor(dev.productId, dev.productName, t && t.DECK_MODELS);
      deckPrev = new Array(deckModel.keys).fill(0);
      pressCounts = {};
      var open = dev.opened ? Promise.resolve() : dev.open();
      return open.then(function () {
        dev.addEventListener('inputreport', onDeckReport);
        deckStatus('Connected (' + how + '): ' + deckModel.name + ', ' + deckModel.keys +
          ' keys, ' + deckModel.fmt.toUpperCase() + ' key images. Press keys — log below. ' +
          'If this deck is also connected in the Stream Deck tab, those presses fire real actions too.');
        logDeck('Connected: ' + deckModel.name + ' (' + deckModel.keys + ' keys)');
        renderKeyMap();
        return true;
      }).catch(function (e) {
        deckStatus('Deck found but could not open it: ' + e.message +
          ' (another app — Elgato software? — may hold it. Close that and retry.)', true);
        deckDev = null; deckModel = null;
        return false;
      });
    }
    function connectDeckTest(useGranted) {
      if (!global.navigator || !navigator.hid) {
        deckStatus('WebHID is not available in this browser. Stream Deck test needs Chrome/Edge ' +
          'on desktop over https/localhost. Safari/iPhone cannot — that is a browser limit.', true);
        return;
      }
      var pick = useGranted
        ? navigator.hid.getDevices().then(function (devs) {
            var d = (devs || []).filter(function (x) { return x.vendorId === 0x0fd9; })[0];
            if (!d) throw new Error('No previously-granted Stream Deck on this browser. Use Connect (picker) first.');
            return [d];
          })
        : navigator.hid.requestDevice({ filters: [{ vendorId: 0x0fd9 }] });
      pick.then(function (devs) {
        if (!devs || !devs.length) {
          deckStatus('No Stream Deck picked (picker cancelled, or none plugged in). Nothing connected.', true);
          return;
        }
        attachDeck(devs[0], useGranted ? 'already-granted device' : 'picker');
      }).catch(function (e) {
        var hint = e && e.name === 'NotFoundError'
          ? ' Picker cancelled or no Elgato device found — check the USB cable.'
          : e && (e.name === 'SecurityError' || e.name === 'NotAllowedError')
            ? ' Browser blocked HID: needs a user click, https/localhost, Chrome/Edge desktop.'
            : '';
        deckStatus('Connect failed: ' + (e && e.message ? e.message : e) + hint, true);
      });
    }

    function keyCanvas(label, bg, size) {
      var t = sdTest();
      if (t && typeof t.keyImage === 'function') return t.keyImage(label, '', bg, size);
      var c = doc.createElement('canvas'); c.width = c.height = size;
      var x = c.getContext('2d');
      x.fillStyle = bg || '#22262d'; x.fillRect(0, 0, size, size);
      x.fillStyle = '#fff'; x.font = 'bold ' + Math.round(size * 0.34) + 'px Arial';
      x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(String(label || ''), size / 2, size / 2);
      return c;
    }
    function bmpBytesFallback(canvas) {
      var size = canvas.width, x = canvas.getContext('2d');
      var img = x.getImageData(0, 0, size, size).data;
      var row = size * 3, pad = (4 - (row % 4)) % 4, imgSize = (row + pad) * size;
      var buf = new ArrayBuffer(54 + imgSize), v = new DataView(buf), u = new Uint8Array(buf);
      u[0] = 0x42; u[1] = 0x4d; v.setUint32(2, 54 + imgSize, true); v.setUint32(10, 54, true);
      v.setUint32(14, 40, true); v.setInt32(18, size, true); v.setInt32(22, size, true);
      v.setUint16(26, 1, true); v.setUint16(28, 24, true); v.setUint32(34, imgSize, true);
      var o = 54;
      for (var yy = size - 1; yy >= 0; yy--) for (var xx = 0; xx < size; xx++) {
        var i = (yy * size + xx) * 4;
        u[o++] = img[i + 2]; u[o++] = img[i + 1]; u[o++] = img[i];
        if (xx === size - 1) o += pad;
      }
      return u;
    }
    function sendKeyImage(i, canvas) {
      var t = sdTest();
      if (deckModel.fmt === 'jpeg') {
        return new Promise(function (res, rej) {
          canvas.toBlob(function (b) { b ? res(b) : rej(new Error('canvas JPEG encode failed')); },
            'image/jpeg', 0.85);
        }).then(function (blob) { return blob.arrayBuffer(); }).then(function (ab) {
          var bytes = new Uint8Array(ab);
          var pkts = (t && t.jpegPackets) ? t.jpegPackets(i, bytes) : jpegPackets(i, bytes);
          return pkts.reduce(function (p, pkt) {
            return p.then(function () { return deckDev.sendReport(2, pkt); });
          }, Promise.resolve());
        });
      }
      var bytes = (t && t.bmpBytes) ? t.bmpBytes(canvas) : bmpBytesFallback(canvas);
      var pkts2 = (t && t.bmpPackets) ? t.bmpPackets(i, bytes) : bmpPackets(i, bytes);
      return pkts2.reduce(function (p, pkt) {
        return p.then(function () { return deckDev.sendReport(2, pkt); });
      }, Promise.resolve());
    }
    function lightAll(mode) {
      if (!deckDev || !deckModel) {
        deckStatus('Connect the deck in this panel first, then light the keys.', true);
        return;
      }
      var errors = [], done = 0;
      var chain = Promise.resolve();
      for (var i = 0; i < deckModel.keys; i++) (function (i) {
        chain = chain.then(function () {
          var canvas = mode === 'black'
            ? keyCanvas('', '#000000', deckModel.size)
            : keyCanvas(String(i + 1), KEY_COLORS[i % KEY_COLORS.length], deckModel.size);
          return sendKeyImage(i, canvas).then(function () { done++; })
            .catch(function (e) { errors.push('key ' + (i + 1) + ': ' + e.message); });
        });
      })(i);
      deckStatus('Lighting ' + deckModel.keys + ' keys…');
      chain.then(function () {
        if (errors.length) {
          deckStatus('Lit ' + done + '/' + deckModel.keys + ' keys. PROTOCOL ERRORS: ' +
            errors.join('; ') + ' — wrong model/format or the deck dropped off USB.', true);
          logDeck('Light test: ' + done + '/' + deckModel.keys + ', errors: ' + errors.join('; '));
        } else {
          deckStatus('All ' + deckModel.keys + ' keys lit ' +
            (mode === 'black' ? 'black (cleared).' : 'with their numbers in color.') +
            ' Every key should show its number — a dark/wrong key is a hardware or model problem.');
          logDeck('Light test OK: ' + done + '/' + deckModel.keys + ' keys');
        }
      });
    }
    function restoreDeck() {
      if (typeof global.drawDeck === 'function') {
        try { global.drawDeck(); } catch (e) {
          deckStatus('drawDeck() failed: ' + e.message, true); return;
        }
        deckStatus('Restore sent via drawDeck(). That repaints ONLY if the deck is connected ' +
          'in the Stream Deck tab (its device handle is not reachable from here). ' +
          'If test colors are still showing, connect in the Stream Deck tab — it paints the normal page on connect.');
        logDeck('Restore requested (drawDeck)');
      } else {
        deckStatus('drawDeck() is not exposed on this page (standalone). ' +
          'Reconnect the deck in the control room Stream Deck tab to repaint the normal page.', true);
      }
    }

    /* ================= B) CAMERA / GUEST ================= */
    function camStatus(m, isErr) {
      var el = $('#cbt-cam-status');
      if (el) { el.textContent = m; el.style.color = isErr ? '#e03a3a' : ''; }
    }
    function renderChecks() {
      var box = $('#cbt-checks');
      if (!box) return;
      box.innerHTML = CHECKLIST.map(function (item) {
        return '<label class="chk" style="display:flex;gap:10px;align-items:flex-start;margin:10px 0">' +
          '<input type="checkbox" data-check="' + item[0] + '"' + (checks[item[0]] ? ' checked' : '') +
          ' style="width:20px;height:20px;flex:none;margin-top:2px">' +
          '<span>' + esc(item[1]) + '</span></label>';
      }).join('');
      box.querySelectorAll('input[data-check]').forEach(function (cb) {
        cb.onchange = function () {
          checks[cb.dataset.check] = !!cb.checked;
          lsSet(CHECK_KEY, JSON.stringify(checks));
          renderCheckProgress();
        };
      });
      renderCheckProgress();
    }
    function renderCheckProgress() {
      var el = $('#cbt-check-progress');
      if (!el) return;
      var done = CHECKLIST.filter(function (i) { return checks[i[0]]; }).length;
      el.textContent = done + ' / ' + CHECKLIST.length + ' checked' +
        (done === CHECKLIST.length ? ' — ready.' : '.');
    }

    function findPeer() {
      if (typeof opts.getPeerConnection === 'function') {
        try { var p = opts.getPeerConnection(); if (p) return { pc: p, src: 'host-provided' }; }
        catch (e) {}
      }
      if (global.__cb && global.__cb.pc)
        return { pc: global.__cb.pc, src: 'this page (window.__cb)' };
      var frame = doc.getElementById('campvw');
      try {
        var w = frame && frame.contentWindow;
        if (w && w.__cb && w.__cb.pc)
          return { pc: w.__cb.pc, src: 'Camera-tab receiver preview (#campvw)' };
      } catch (e) { /* cross-origin: readout says so below */ }
      return null;
    }
    function trackInfo(t) {
      var s = {};
      try { s = t.getSettings ? t.getSettings() : {}; } catch (e) {}
      return t.kind + ': ' + (t.label || '(no label)') + ' [' + t.readyState +
        (t.enabled ? '' : ', disabled') + (t.muted ? ', muted' : '') + ']' +
        (s.width ? ' ' + s.width + 'x' + s.height + (s.frameRate ? '@' + Math.round(s.frameRate) : '') : '');
    }
    function renderCamReadout() {
      var el = $('#cbt-cam-readout');
      if (!el) return;
      var found = findPeer();
      var rows = [];
      if (!found) {
        rows.push(['Peer connection', 'none found — no receiver preview loaded and no call on this page. ' +
          'Load the receiver preview in the Camera tab (or open the receiver that will air) and exchange codes there. ' +
          'This readout then shows live signaling/ICE/track state.']);
      } else {
        var pc = found.pc;
        rows.push(['Source', found.src]);
        rows.push(['Signaling', pc.signalingState || '—']);
        rows.push(['ICE connection', pc.iceConnectionState || '—']);
        rows.push(['ICE gathering', pc.iceGatheringState || '—']);
        rows.push(['Connection', pc.connectionState || '—']);
        try {
          var senders = pc.getSenders ? pc.getSenders() : [];
          rows.push(['Sending tracks', senders.filter(function (s) { return s.track; })
            .map(function (s) { return trackInfo(s.track); }).join(' · ') || 'none']);
          var receivers = pc.getReceivers ? pc.getReceivers() : [];
          rows.push(['Receiving tracks', receivers.filter(function (r) { return r.track; })
            .map(function (r) { return trackInfo(r.track); }).join(' · ') || 'none yet']);
        } catch (e) {
          rows.push(['Tracks', 'could not read: ' + e.message]);
        }
      }
      /* receiver preview video element, if reachable */
      var frame = doc.getElementById('campvw');
      try {
        var d = frame && frame.contentDocument;
        var v = d && d.getElementById('remote');
        if (v) rows.push(['Receiver video', 'readyState ' + v.readyState +
          ', ' + (v.videoWidth || 0) + 'x' + (v.videoHeight || 0) +
          (v.paused ? ', paused' : ', playing') + (v.muted ? ', muted' : '')]);
      } catch (e) {}
      el.innerHTML = rows.map(function (r) {
        return '<div style="display:flex;gap:12px;padding:6px 0;border-bottom:1px solid var(--edge,#24344a)">' +
          '<b style="flex:0 0 170px">' + esc(r[0]) + '</b><span>' + esc(r[1]) + '</span></div>';
      }).join('');
      var ev = $('#cbt-cam-events');
      if (ev) ev.innerHTML = camEvents.length
        ? camEvents.map(function (l) {
            return '<div style="padding:4px 0;border-bottom:1px solid var(--edge,#24344a)">' + esc(l) + '</div>';
          }).join('')
        : '<p class="note">No receiver events heard yet this session.</p>';
    }
    /* Receiver postMessages: event/state/kind ONLY. The offer/answer
       codes riding in some of these are never read or logged. */
    function onCamMessage(e) {
      var d = e && e.data;
      if (!d || d.source !== 'cb-camera' || !d.event) return;
      var line = new Date().toLocaleTimeString() + '  receiver: ' + String(d.event) +
        (d.state ? ' (' + String(d.state) + ')' : '') +
        (d.kind ? ' [' + String(d.kind) + ' track]' : '') +
        (d.mode ? ' [' + String(d.mode) + ']' : '');
      camEvents.unshift(line);
      camEvents = camEvents.slice(0, 20);
      renderCamReadout();
    }

    function startLocalCam() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        camStatus('getUserMedia is not available in this browser/context (needs https/localhost). ' +
          'Local camera test cannot run here.', true);
        return;
      }
      camStatus('Asking this browser for camera + mic…');
      navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: { echoCancellation: true, noiseSuppression: true }
      }).then(function (stream) {
        stopLocalCam(true);
        localStream = stream;
        var v = $('#cbt-local-video');
        if (v) { v.srcObject = stream; v.muted = true; v.play().catch(function () {}); v.style.display = 'block'; }
        var info = $('#cbt-local-tracks');
        if (info) info.textContent = stream.getTracks().map(trackInfo).join(' · ');
        camStatus('Local camera + mic OK in this browser. Talk — the mic level should move. ' +
          'This tests THIS machine only; the guest still has to pass on theirs.');
        /* mic level */
        try {
          var AC = global.AudioContext || global.webkitAudioContext;
          if (AC && stream.getAudioTracks().length) {
            actx = new AC();
            var src = actx.createMediaStreamSource(stream);
            analyser = actx.createAnalyser(); analyser.fftSize = 512;
            src.connect(analyser);
            var buf = new Float32Array(analyser.fftSize);
            clearInterval(levelTimer);
            levelTimer = setInterval(function () {
              var bar = $('#cbt-mic-level');
              if (!bar || !analyser) return;
              analyser.getFloatTimeDomainData(buf);
              var sum = 0;
              for (var i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
              var rms = Math.sqrt(sum / buf.length);
              bar.style.width = Math.min(100, Math.round(rms * 300)) + '%';
            }, 100);
          }
        } catch (e) { /* level meter is a bonus; preview already proves the mic track */ }
        if (navigator.mediaDevices.enumerateDevices) {
          navigator.mediaDevices.enumerateDevices().then(function (devs) {
            var cams = devs.filter(function (x) { return x.kind === 'videoinput'; });
            var mics = devs.filter(function (x) { return x.kind === 'audioinput'; });
            var el2 = $('#cbt-local-devices');
            if (el2) el2.textContent = 'Devices this browser can see: ' + cams.length +
              ' camera(s), ' + mics.length + ' mic(s)' +
              (cams.length ? ' — ' + cams.map(function (c) { return c.label || '(unlabeled)'; }).join(', ') : '');
          }).catch(function () {});
        }
      }).catch(function (e) {
        var hint = e && e.name === 'NotAllowedError'
          ? ' Permission denied — allow camera/mic for this site in the browser, then retry.'
          : e && e.name === 'NotFoundError'
            ? ' No camera/mic found on this machine.'
            : e && e.name === 'NotReadableError'
              ? ' Camera is busy — another app/tab (OBS?) may hold it.'
              : '';
        camStatus('Local camera test failed: ' + (e && e.message ? e.message : e) + hint, true);
      });
    }
    function stopLocalCam(quiet) {
      clearInterval(levelTimer); levelTimer = null;
      if (localStream) {
        localStream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
        localStream = null;
      }
      if (actx) { try { actx.close(); } catch (e) {} actx = null; analyser = null; }
      var v = $('#cbt-local-video');
      if (v) { v.srcObject = null; v.style.display = 'none'; }
      var bar = $('#cbt-mic-level');
      if (bar) bar.style.width = '0%';
      if (!quiet) camStatus('Local camera test stopped; tracks released.');
    }

    /* ================= build ================= */
    page = doc.createElement('div');
    if (opts.asTabPage) { page.className = 'tabpage'; page.id = 'tab-tests'; }
    page.innerHTML =
      '<h3>Stream Deck test</h3>' +
      '<p class="note"><b>Order matters:</b> run this test <b>before</b> connecting the deck in the ' +
      'Stream Deck tab. If it is already connected there, pressing keys here ALSO fires the real ' +
      'actions (TAKE, cues…) — that listener cannot be switched off from this panel. ' +
      'WebHID needs Chrome/Edge on desktop.</p>' +
      '<div class="row" style="display:flex;gap:10px;flex-wrap:wrap">' +
      '<button class="big" id="cbt-deck-connect" style="flex:1">Connect deck for test (USB picker)</button>' +
      '<button id="cbt-deck-granted">Use already-granted deck</button></div>' +
      '<div class="row" style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap">' +
      '<button class="big" id="cbt-deck-light" style="flex:1">Light all keys (numbered)</button>' +
      '<button id="cbt-deck-black">Clear keys (black)</button>' +
      '<button id="cbt-deck-restore">Restore normal page</button></div>' +
      '<p class="note" id="cbt-deck-status" style="margin-top:10px"></p>' +
      '<p style="font-size:18px;font-weight:800" id="cbt-deck-last">Last press: —</p>' +
      '<label>Press log maps to page</label>' +
      '<div class="row" style="display:flex;gap:8px;flex-wrap:wrap">' +
      PAGE_NAMES.map(function (n, p) {
        return '<button id="cbt-mappage-' + p + '">' + esc(n) + '</button>';
      }).join('') +
      '<button id="cbt-deck-clearlog">Clear press log</button></div>' +
      '<h3>Key map preview (all pages)</h3><div id="cbt-keymap"></div>' +
      '<h3>Press log</h3><div id="cbt-deck-log"><p class="note">No presses yet.</p></div>' +

      '<h3 style="margin-top:28px">Camera / guest guided test</h3>' +
      '<p class="note">Same Wi-Fi works best — direct peer-to-peer, no relay server. ' +
      'Work the checklist top to bottom; the readout under it is live.</p>' +
      '<p class="note" id="cbt-check-progress"></p>' +
      '<div id="cbt-checks"></div>' +
      '<div class="row" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px">' +
      '<button id="cbt-check-reset">Reset checklist</button>' +
      '<button onclick="window.open(\'camera.html?mode=receive&amp;label=GUEST\',\'_blank\')">Open receiver tab</button>' +
      '<button onclick="window.open(\'guest.html\',\'_blank\')">Open guest page</button>' +
      '<button onclick="window.open(\'camera.html?mode=send\',\'_blank\')">Open my camera (send)</button></div>' +
      '<h3>Connection readout (live)</h3><div id="cbt-cam-readout"></div>' +
      '<h3>Receiver events</h3><div id="cbt-cam-events"></div>' +
      '<h3>This browser: camera + mic test</h3>' +
      '<div class="row" style="display:flex;gap:10px;flex-wrap:wrap">' +
      '<button class="big" id="cbt-cam-start" style="flex:1">Start local camera test</button>' +
      '<button id="cbt-cam-stop">Stop</button></div>' +
      '<video id="cbt-local-video" playsinline muted ' +
      'style="display:none;width:100%;aspect-ratio:16/9;background:#000;border-radius:12px;margin-top:12px;object-fit:cover"></video>' +
      '<label>Mic level</label>' +
      '<div style="height:16px;background:#0a101a;border:1px solid var(--edge,#24344a);border-radius:8px;overflow:hidden">' +
      '<div id="cbt-mic-level" style="height:100%;width:0%;background:#2fae57;transition:width .1s"></div></div>' +
      '<p class="note" id="cbt-local-tracks" style="margin-top:8px"></p>' +
      '<p class="note" id="cbt-local-devices"></p>' +
      '<p class="note" id="cbt-cam-status" style="margin-top:8px"></p>';

    container.appendChild(page);

    $('#cbt-deck-connect').onclick = function () { connectDeckTest(false); };
    $('#cbt-deck-granted').onclick = function () { connectDeckTest(true); };
    $('#cbt-deck-light').onclick = function () { lightAll('numbered'); };
    $('#cbt-deck-black').onclick = function () { lightAll('black'); };
    $('#cbt-deck-restore').onclick = restoreDeck;
    $('#cbt-deck-clearlog').onclick = function () {
      deckLog = []; pressCounts = {};
      logDeck('Press log cleared.');
      var last = $('#cbt-deck-last');
      if (last) last.textContent = 'Last press: —';
      renderKeyMap();
    };
    PAGE_NAMES.forEach(function (n, p) {
      $('#cbt-mappage-' + p).onclick = function () { mapPage = p; renderKeyMap(); };
    });
    $('#cbt-check-reset').onclick = function () {
      checks = {}; lsSet(CHECK_KEY, '{}'); renderChecks();
    };
    $('#cbt-cam-start').onclick = startLocalCam;
    $('#cbt-cam-stop').onclick = function () { stopLocalCam(false); };

    if (!global.navigator || !navigator.hid) {
      deckStatus('WebHID is not available in this browser — deck test needs Chrome/Edge on desktop. ' +
        'Key map preview below still works inside control.html.', true);
    } else {
      deckStatus('Not connected yet. Plug the deck in, then Connect. ' +
        (sdTest() ? 'Using control.html\'s own key-image code (__sdTest).'
                  : 'Standalone: using built-in key-image encoders.'));
      /* surface an already-granted deck without a picker */
      if (navigator.hid.getDevices) {
        navigator.hid.getDevices().then(function (devs) {
          var d = (devs || []).filter(function (x) { return x.vendorId === 0x0fd9; })[0];
          if (d && !deckDev) {
            var m = modelFor(d.productId, d.productName, sdTest() && sdTest().DECK_MODELS);
            deckStatus('A previously-granted deck is available: ' + m.name +
              '. Hit "Use already-granted deck" (no picker), or Connect to pick again.');
          }
        }).catch(function () {});
      }
      if (navigator.hid.addEventListener) {
        navigator.hid.addEventListener('disconnect', function (e) {
          if (deckDev && e.device === deckDev) {
            deckStatus('Deck disconnected (USB). Reconnect and Connect again.', true);
            logDeck('Deck disconnected');
            deckDev = null; deckModel = null; renderKeyMap();
          }
        });
      }
    }

    renderKeyMap();
    renderChecks();
    renderCamReadout();
    global.addEventListener('message', onCamMessage);
    var readoutTimer = setInterval(function () {
      /* cheap 1s poll, only while this tab is the visible one
         (or standalone, where there is no tab switcher) */
      if (doc.hidden) return;
      if (opts.asTabPage && !page.classList.contains('on')) return;
      renderCamReadout();
    }, 1000);

    var api = {
      root: page,
      connectDeckTest: connectDeckTest,
      lightAll: lightAll,
      restoreDeck: restoreDeck,
      startLocalCam: startLocalCam,
      stopLocalCam: function () { stopLocalCam(false); },
      renderCamReadout: renderCamReadout,
      renderKeyMap: renderKeyMap,
      state: function () {
        return {
          deckConnected: !!deckDev,
          deckModel: deckModel ? deckModel.name : null,
          keys: deckModel ? deckModel.keys : null,
          pressCounts: Object.assign({}, pressCounts),
          localCamOn: !!localStream,
          checklistDone: CHECKLIST.filter(function (i) { return checks[i[0]]; }).length,
          checklistTotal: CHECKLIST.length
        };
      },
      destroy: function () {
        clearInterval(readoutTimer);
        global.removeEventListener('message', onCamMessage);
        stopLocalCam(true);
        if (deckDev) {
          try { deckDev.removeEventListener('inputreport', onDeckReport); } catch (e) {}
        }
      }
    };
    return api;
  }

  function start(opts) {
    opts = opts || {};
    if (started) return started;
    var doc = global.document;
    if (!doc || !doc.body) return null;
    var tabs = doc.querySelector('#dock .tabs');
    var dock = doc.getElementById('dock');
    var api;
    if (tabs && dock && !opts.container) {
      var holder = doc.createElement('div');
      api = mount(holder, Object.assign({}, opts, { asTabPage: true }));
      dock.appendChild(holder.firstChild);
      var btn = doc.createElement('button');
      btn.textContent = 'Tests'; btn.dataset.tab = 'tests';
      btn.onclick = function () {
        if (typeof global.tab === 'function') global.tab('tests');
        if (api) { api.renderKeyMap(); api.renderCamReadout(); }
      };
      tabs.appendChild(btn);
    } else {
      var slot = opts.container || doc.getElementById('tests-slot') || doc.body;
      api = mount(slot, opts);
      if (api && api.root && !opts.container) { api.root.classList.add('on'); api.root.style.display = 'block'; }
    }
    started = api;
    global.__testsPanel = api;
    return api;
  }

  var exportsObj = {
    version: 1,
    start: start,
    mount: mount,
    modelFor: modelFor,
    parseInputReport: parseInputReport,
    jpegPackets: jpegPackets,
    bmpPackets: bmpPackets,
    CHECKLIST: CHECKLIST,
    PAGE_NAMES: PAGE_NAMES,
    FALLBACK_MODELS: FALLBACK_MODELS
  };
  global.CoastBeaconTests = exportsObj;
  if (typeof module !== 'undefined' && module.exports) module.exports = exportsObj;
  if (global.document) {
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
