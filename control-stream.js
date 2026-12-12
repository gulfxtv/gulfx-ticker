/* ============================================================
   Coast Beacon — STREAM TAB (YouTube / Facebook / website)
   Snippet only: does NOT edit control.html. Auto-starts when
   #dock exists (adds a "Stream" tab, same convention as
   control-audience.js / control-ads.js), or mount anywhere:
     <script src="control-stream.js"></script>
     window.CBStream.mount(el)  -> render panel inside el
     window.CBStream.status()   -> {youtube,facebook,watch,savedToState}
   Alias: window.CoastBeaconStream (same object).

   Watch URLs: localStorage cb_stream_links_v1 AND control
   state via __saveControlState under state.streamLinks =
   {youtube, facebook, watch, updated} — watch.html can read
   control.json state.streamLinks.youtube/.facebook and show
   "Watch on YouTube / Facebook" buttons (not wired there yet;
   this module only publishes the key).
   QR: uses the repo's own encoder, window.CB_GFX.drawQR from
   graphics-shared.js (already loaded by control.html). No
   external QR API. If CB_GFX is absent the QR box says so.
   NO stream keys anywhere in this tab, and NO fake live
   status: this page cannot see whether YouTube/Facebook is
   actually live, so it never claims to.
   ============================================================ */
(function (global) {
  'use strict';
  var LS = 'cb_stream_links_v1';
  var DEFAULT_WATCH = 'https://gulfxtv.github.io/gulfx-ticker/watch.html';

  function lsGet(k) { try { return global.localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); } catch (e) {} }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function defaultWatch() {
    try {
      if (/^https?:$/.test(global.location.protocol))
        return global.location.origin +
          global.location.pathname.replace(/[^/]*$/, '') + 'watch.html';
    } catch (e) {}
    return DEFAULT_WATCH;
  }
  function loadLinks() {
    var links = { youtube: '', facebook: '', watch: defaultWatch() };
    try {
      var j = JSON.parse(lsGet(LS) || 'null');
      if (j) {
        links.youtube = String(j.youtube || '');
        links.facebook = String(j.facebook || '');
        if (j.watch) links.watch = String(j.watch);
      }
    } catch (e) {}
    return links;
  }
  var links = loadLinks();
  var savedToState = false;

  /* Watch-URL validation. Rejects anything key-shaped: rtmp(s)://,
     FB-... stream keys, ?key= params, non-https, wrong hosts. */
  function validate(kind, raw) {
    var v = String(raw || '').trim();
    if (!v) return { ok: true, value: '' }; /* blank = clear */
    if (/^rtmps?:/i.test(v) || /\bFB-\d/i.test(v) || /[?&](key|streamkey|stream_key)=/i.test(v))
      return { ok: false, error: 'That looks like a stream key / RTMP address. NEVER paste stream keys here — keys go in OBS only. Paste the public watch URL instead.' };
    var u;
    try { u = new URL(v); } catch (e) { return { ok: false, error: 'Not a valid URL.' }; }
    if (u.protocol !== 'https:') return { ok: false, error: 'URL must start with https://' };
    var h = u.hostname.toLowerCase();
    if (kind === 'youtube' && !/(^|\.)youtube\.com$/.test(h) && h !== 'youtu.be')
      return { ok: false, error: 'YouTube watch URL must be on youtube.com or youtu.be.' };
    if (kind === 'facebook' && !/(^|\.)facebook\.com$/.test(h) && h !== 'fb.watch')
      return { ok: false, error: 'Facebook watch URL must be on facebook.com or fb.watch.' };
    return { ok: true, value: u.href };
  }
  function embedCode(watchUrl) {
    return '<!-- Coast Beacon live player (GulfX TV) -->\n' +
      '<div style="position:relative;width:100%;aspect-ratio:16/9;background:#0d1420;border-radius:12px;overflow:hidden">\n' +
      '  <iframe src="' + esc(watchUrl) + '" title="Coast Beacon live — GulfX TV"\n' +
      '    style="position:absolute;inset:0;width:100%;height:100%;border:0"\n' +
      '    allow="autoplay; fullscreen" allowfullscreen loading="lazy"></iframe>\n' +
      '</div>';
  }
  function status() {
    return { youtube: links.youtube || null, facebook: links.facebook || null,
             watch: links.watch, savedToState: savedToState };
  }

  function injectCSS(doc) {
    if (doc.getElementById('cbstream-css')) return;
    var st = doc.createElement('style'); st.id = 'cbstream-css';
    st.textContent =
      '.cbstream .warn{border:2px solid var(--red,#e03a3a);border-radius:12px;padding:12px 14px;margin:12px 0;font-weight:700}' +
      '.cbstream ol{margin:8px 0 8px 20px;line-height:1.65;font-size:14px}' +
      '.cbstream textarea{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.5px;min-height:110px}' +
      '.cbstream .msg{font-size:13px;margin-top:8px;white-space:pre-wrap}' +
      '.cbstream .msg.ok{color:var(--grn,#2fae57);font-weight:700}' +
      '.cbstream .msg.bad{color:var(--red,#e03a3a);font-weight:700}' +
      '.cbstream .qrwrap{display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start;margin-top:10px}' +
      '.cbstream canvas.qr{background:#fff;border-radius:10px;width:220px;height:220px}' +
      '@media(max-width:640px){.cbstream .row{flex-wrap:wrap}}';
    (doc.head || doc.body).appendChild(st);
  }

  var OBS_COMMON =
    '<b>OBS settings (1080p30):</b> Settings → Video: Base + Output <b>1920×1080</b>, FPS <b>30</b>. ' +
    'Settings → Output (Advanced) → Streaming: Encoder <b>NVENC H.264</b> (or x264 / Apple VT / QuickSync), ' +
    'Rate Control <b>CBR</b>, Keyframe Interval <b>2s</b>, Profile <b>High</b>. ' +
    'Audio: AAC <b>128–160 kbps</b>, 44.1/48 kHz. Keep total bitrate under ~70% of your real upload speed.';

  function buildPanel(doc, host) {
    injectCSS(doc);
    host.classList.add('cbstream');
    host.innerHTML =
      '<h3>Stream — YouTube / Facebook / website</h3>' +
      '<div class="warn">⚠ NEVER enter a stream key in this control room. ' +
      'Stream keys go in OBS only (Settings → Stream). Anyone with a key can broadcast as GulfX TV. ' +
      'This tab only stores public <b>watch</b> URLs.</div>' +
      '<p class="note">This tab is a setup guide + link keeper. It <b>cannot see whether YouTube or Facebook ' +
      'is actually live</b> — check the platform dashboard / OBS stats for that. No status is faked here.</p>' +

      '<h3>YouTube Live</h3><ol>' +
      '<li>Go to <a href="https://studio.youtube.com" target="_blank" rel="noopener">studio.youtube.com</a> → ' +
      '<b>Create → Go live</b>. (First time: YouTube may require phone verification and up to 24h to enable live.)</li>' +
      '<li>Pick the <b>Stream</b> tab (streaming software). Set title, description, visibility (Public/Unlisted), ' +
      'and latency (Normal is safest for a 24/7 channel; Low adds buffering risk).</li>' +
      '<li>Copy the <b>Stream key</b> (eye icon reveals it) and the <b>Stream URL</b> ' +
      '(<code>rtmp://a.rtmp.youtube.com/live2</code>). The default key is persistent — reuse it; ' +
      'hit <b>Reset</b> immediately if it ever leaks.</li>' +
      '<li>In OBS: Settings → Stream → Service <b>YouTube - RTMPS</b>, paste the key there, Apply. ' +
      '(Custom service + the Stream URL also works.)</li>' +
      '<li>' + OBS_COMMON + ' YouTube 1080p30 H.264: their table says 5 Mbps minimum / up to ~14 Mbps; ' +
      'practically <b>6,000–8,000 kbps</b> looks great and is upload-friendly — go higher only if upload holds it.</li>' +
      '<li>OBS → <b>Start Streaming</b>, wait for the preview in YouTube Live Control Room, then <b>Go Live</b> there. ' +
      'Copy the public watch URL (youtube.com/live/… or the Share link) into the field below.</li></ol>' +

      '<h3>Facebook Live</h3><ol>' +
      '<li>Go to <a href="https://www.facebook.com/live/create" target="_blank" rel="noopener">facebook.com/live/create</a> ' +
      '(Live Producer) → <b>Choose where to post</b> → the GulfX TV Page → <b>Go live / Set up live video</b>. ' +
      '(Meta requires: account 60+ days old, Page 100+ followers, and content-creation access on the Page.)</li>' +
      '<li>Under <b>Select a video source</b> choose <b>Streaming software</b>. The <b>Stream key</b> appears with Copy/Reset.</li>' +
      '<li>Open <b>Advanced settings</b>: turn on <b>Persistent stream key</b> (otherwise a fresh key every broadcast) ' +
      'and copy the <b>Server URL</b> (<code>rtmps://live-api-s.facebook.com:443/rtmp/</code> — RTMPS only).</li>' +
      '<li>In OBS: Settings → Stream → Service <b>Facebook Live</b>, paste the key there, Apply.</li>' +
      '<li>' + OBS_COMMON + ' Facebook 1080p30: <b>3,000–6,000 kbps</b> CBR (6,000 max at 30fps), H.264 Level 4.1, ' +
      'audio 128 kbps / 44.1 kHz. Heads-up: Facebook ends a live broadcast after <b>8 hours</b> — it is not a true 24/7 home.</li>' +
      '<li>OBS → <b>Start Streaming</b>, wait for the preview in Live Producer, add title/description, then <b>Go Live Now</b>. ' +
      'Copy the post/video URL into the field below.</li></ol>' +
      '<p class="note"><b>Both at once?</b> One OBS instance streams to one destination. For YouTube + Facebook ' +
      'simultaneously use a multi-output OBS plugin, a second OBS instance/profile, or a restream service — ' +
      'and if both share one encode, the Facebook 6,000 kbps cap wins.</p>' +

      '<h3>Watch links (public URLs only)</h3>' +
      '<label>YouTube watch URL</label><input data-p="yt" placeholder="https://www.youtube.com/live/...">' +
      '<label>Facebook watch URL</label><input data-p="fb" placeholder="https://www.facebook.com/.../videos/...">' +
      '<div class="row" style="margin-top:12px;flex-wrap:wrap">' +
      '<button class="big" data-p="save">Save watch links</button></div>' +
      '<p class="msg" data-p="links-msg"></p>' +
      '<p class="note">Saved on this browser and into control state as <code>state.streamLinks</code> ' +
      'so watch.html can show “Watch on YouTube / Facebook” buttons. Blank clears a link.</p>' +

      '<h3>Website embed (gulfxtv.com)</h3>' +
      '<p class="note">Paste this into any page on gulfxtv.com (or anywhere) for a responsive 16:9 Coast Beacon player. ' +
      'It embeds the watch page — no stream key, nothing secret.</p>' +
      '<label>Watch page URL</label><input data-p="watch">' +
      '<label>Embed code</label><textarea data-p="embed" readonly></textarea>' +
      '<div class="row" style="margin-top:12px;flex-wrap:wrap">' +
      '<button class="big" data-p="copy-embed">Copy embed code</button>' +
      '<button data-p="copy-watch">Copy watch link</button>' +
      '<button data-p="open-watch">Open watch page</button></div>' +
      '<p class="msg" data-p="embed-msg"></p>' +

      '<h3>QR code — watch page</h3>' +
      '<p class="note">Point a phone camera at it to open the watch page. Generated on this device ' +
      '(repo QR encoder from graphics-shared.js — no external service). Print it for the studio door / events.</p>' +
      '<div class="qrwrap"><canvas class="qr" data-p="qr" width="440" height="440"></canvas>' +
      '<div><p class="note" data-p="qr-url"></p>' +
      '<div class="row" style="margin-top:10px;flex-wrap:wrap">' +
      '<button class="big" data-p="qr-download">Download QR PNG</button>' +
      '<button data-p="qr-redraw">Redraw QR</button></div>' +
      '<p class="msg" data-p="qr-msg"></p></div></div>';

    var q = function (n) { return host.querySelector('[data-p="' + n + '"]'); };
    function setMsg(n, text, cls) {
      var el = q(n); if (!el) return;
      el.textContent = text; el.className = 'msg' + (cls ? ' ' + cls : '');
    }
    function paint() {
      q('yt').value = links.youtube;
      q('fb').value = links.facebook;
      q('watch').value = links.watch;
      q('embed').value = embedCode(links.watch);
      q('qr-url').textContent = links.watch;
      drawQR();
    }
    function drawQR() {
      var cv = q('qr');
      if (global.CB_GFX && typeof global.CB_GFX.drawQR === 'function') {
        if (global.CB_GFX.drawQR(cv, links.watch)) { setMsg('qr-msg', ''); return; }
        setMsg('qr-msg', 'Watch URL too long for the QR encoder (>213 bytes). Shorten it.', 'bad');
      } else {
        var ctx = cv.getContext('2d');
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
        ctx.fillStyle = '#0a101a'; ctx.font = 'bold 26px system-ui'; ctx.textAlign = 'center';
        ctx.fillText('QR encoder not loaded', cv.width / 2, cv.height / 2 - 10);
        ctx.font = '20px system-ui';
        ctx.fillText('load graphics-shared.js first', cv.width / 2, cv.height / 2 + 24);
        setMsg('qr-msg', 'window.CB_GFX missing — load graphics-shared.js before control-stream.js, then Redraw.', 'bad');
      }
    }
    function copyText(text, msgEl, okText) {
      function fallback() {
        var ta = doc.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        doc.body.appendChild(ta); ta.select();
        try { doc.execCommand('copy'); setMsg(msgEl, okText, 'ok'); }
        catch (e) { setMsg(msgEl, 'Copy failed — select and copy manually.', 'bad'); }
        doc.body.removeChild(ta);
      }
      if (navigator.clipboard && navigator.clipboard.writeText)
        navigator.clipboard.writeText(text).then(function () { setMsg(msgEl, okText, 'ok'); }, fallback);
      else fallback();
    }

    q('save').onclick = function () {
      var yt = validate('youtube', q('yt').value);
      var fb = validate('facebook', q('fb').value);
      if (!yt.ok) { setMsg('links-msg', 'YouTube: ' + yt.error, 'bad'); return; }
      if (!fb.ok) { setMsg('links-msg', 'Facebook: ' + fb.error, 'bad'); return; }
      links.youtube = yt.value; links.facebook = fb.value;
      lsSet(LS, JSON.stringify(links));
      paint();
      if (typeof global.__saveControlState === 'function') {
        global.__saveControlState({ streamLinks: {
          youtube: links.youtube, facebook: links.facebook,
          watch: links.watch, updated: Date.now() } }, 'stream links')
          .then(function (ok) {
            savedToState = !!ok;
            setMsg('links-msg', ok
              ? 'Saved on this browser + into control state (state.streamLinks). watch.html can read them from control.json.'
              : 'Saved on this browser only — control.json write failed (token?). watch.html will not see them yet.',
              ok ? 'ok' : 'bad');
          }).catch(function () {
            savedToState = false;
            setMsg('links-msg', 'Saved on this browser only — control.json write failed (token?).', 'bad');
          });
      } else {
        savedToState = false;
        setMsg('links-msg', 'Saved on this browser only — save-state hook missing (control.html not loaded?).', 'bad');
      }
    };
    q('watch').addEventListener('change', function () {
      var v = validate('watch', this.value);
      if (!v.ok || !v.value) { setMsg('embed-msg', 'Watch URL: ' + (v.error || 'cannot be blank.'), 'bad'); paint(); return; }
      links.watch = v.value;
      lsSet(LS, JSON.stringify(links));
      paint();
      setMsg('embed-msg', 'Watch URL updated. Hit “Save watch links” to also publish it to control state.', 'ok');
    });
    q('copy-embed').onclick = function () { copyText(q('embed').value, 'embed-msg', 'Embed code copied.'); };
    q('copy-watch').onclick = function () { copyText(links.watch, 'embed-msg', 'Watch link copied: ' + links.watch); };
    q('open-watch').onclick = function () { global.open(links.watch, '_blank', 'noopener'); };
    q('qr-redraw').onclick = drawQR;
    q('qr-download').onclick = function () {
      drawQR();
      var a = doc.createElement('a');
      a.href = q('qr').toDataURL('image/png');
      a.download = 'coast-beacon-watch-qr.png';
      a.click();
    };

    /* adopt published links if this browser has none saved */
    if (!links.youtube && !links.facebook && global.fetch) {
      fetch('control.json?t=' + Date.now(), { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var sl = j && j.state && j.state.streamLinks;
          if (sl && (sl.youtube || sl.facebook)) {
            links.youtube = String(sl.youtube || '');
            links.facebook = String(sl.facebook || '');
            if (sl.watch) links.watch = String(sl.watch);
            savedToState = true;
            lsSet(LS, JSON.stringify(links));
            paint();
          }
        }).catch(function () {});
    }
    paint();
    return { refresh: paint };
  }

  function mount(el) {
    if (!el) return null;
    if (el.__cbStreamPanel) return el.__cbStreamPanel;
    var panel = buildPanel(el.ownerDocument || global.document, el);
    el.__cbStreamPanel = panel;
    return panel;
  }

  function start(opts) {
    opts = opts || {};
    if (global.__cbStream && !opts.force) return global.__cbStream;
    var doc = global.document;
    if (!doc || !doc.getElementById('dock')) return null;
    var tabs = doc.querySelector('#dock .tabs');
    if (tabs && !doc.querySelector('#dock .tabs [data-tab="stream"]')) {
      var btn = doc.createElement('button');
      btn.dataset.tab = 'stream'; btn.textContent = 'Stream';
      btn.onclick = function () { if (typeof global.tab === 'function') global.tab('stream'); };
      tabs.appendChild(btn);
    }
    var page = doc.getElementById('tab-stream');
    if (!page) {
      page = doc.createElement('div');
      page.className = 'tabpage'; page.id = 'tab-stream';
      doc.getElementById('dock').appendChild(page);
    }
    mount(page);
    var api = { mount: mount, status: status, start: start,
                validate: validate, embedCode: embedCode };
    global.__cbStream = api;
    return api;
  }

  var api = { mount: mount, status: status, start: start,
              validate: validate, embedCode: embedCode };
  global.CBStream = api;
  global.CoastBeaconStream = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global.document) {
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
