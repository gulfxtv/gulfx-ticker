/* ============================================================
   Coast Beacon — MUSIC PANEL (control)
   Snippet only: does NOT edit control.html. Auto-starts.
   Integration: <script src="control-music.js"></script>
   Adds a "Music" tab to #dock .tabs (existing tab() switcher);
   without #dock, appends a section to <body> instead.
   Load order: before control-security.js / control-roles.js so
   the Music tab gets role-gated (default gate: Operator).

   WHAT THIS IS / IS NOT:
   - A status board for the four music routes + a local bed
     player slot for a track LUKE supplies (upload or URL).
   - It bundles NO music and synthesizes NO beds. If Luke has
     not supplied a licensed file/URL, nothing plays.
   - Playing here plays in THIS control-room browser only. It
     does not put audio on the channel, into OBS, or on air —
     routing a bed to air is an OBS/channel step, not this tab.
   - Nothing here is a license. The cards say what is pending,
     what to get in writing, and what to verify per track.

   Status facts: Dec 11, 2026 research. Prices are as noted
   then — the UI labels them "verify current pricing".
   ============================================================ */
(function (global) {
  'use strict';

  var PD_EXAMPLES = [
    { title: 'Crazy Blues', artist: 'Mamie Smith and Her Jazz Hounds', year: 1920 },
    { title: 'Down Hearted Blues', artist: 'Bessie Smith', year: 1923 },
    { title: 'Dippermouth Blues', artist: "King Oliver's Creole Jazz Band", year: 1923 },
    { title: 'Rhapsody in Blue', artist: 'George Gershwin with Paul Whiteman', year: 1924 },
    { title: 'St. Louis Blues', artist: 'Bessie Smith', year: 1925 }
  ];

  /* Local-artist direct-license template. Plain-language starting
     draft with blanks — NOT legal advice, NOT signed by anyone.
     Generated client-side as a .txt download. */
  function licenseTemplate() {
    return [
      'COAST BEACON — LOCAL ARTIST MUSIC LICENSE (TEMPLATE DRAFT)',
      '==========================================================',
      'Plain-language starting draft with blanks. This is not legal',
      'advice. Fill every blank, have both sides read it, sign it,',
      'and keep a copy BEFORE the track airs. If the artist does not',
      'own both the song and the recording, this alone is not enough.',
      '',
      'Date: ____________________',
      '',
      'Licensor (artist / rights holder): ________________________',
      '  Contact email: ___________________________________________',
      'Licensee: ____________________ [confirm legal entity, e.g.',
      '  Portal 228 d/b/a GulfX TV] operating Coast Beacon.',
      '',
      'TRACK(S) COVERED (title — artist — length; attach list if more):',
      '  1. _______________________________________________________',
      '  2. _______________________________________________________',
      '',
      'RIGHTS GRANTED. Licensor grants Licensee a non-exclusive',
      'license to use the track(s) above — including both the musical',
      'composition and the sound recording, to the extent Licensor',
      'owns or controls them — on the Coast Beacon channel and its',
      'related pages/accounts, specifically:',
      '  [ ] 24/7 sponsor-supported linear video channel/stream',
      '  [ ] Replays, archives, and on-demand copies of broadcasts',
      '  [ ] Short clips / promos / social posts promoting the channel',
      '  [ ] Background bed under voice (ducking, fades, loops, edits',
      '      for length) — no change to lyrics/melody beyond that',
      '',
      'TERM: from ____________ to ____________ (or: __________ years),',
      'then this license ends unless renewed in writing.',
      'TERRITORY: _________________________________________________',
      '  (note: an internet stream is effectively worldwide — say so',
      '   explicitly if that is the intent).',
      '',
      'FEE: $____________ [one-time / per month / per year / $0 —',
      '  write it out], payable ____________________.',
      'CREDIT: Licensee will credit as follows (or "no credit',
      '  required"): ______________________________________________',
      '',
      'LICENSOR PROMISES: Licensor owns or controls the rights',
      'granted above, the track(s) do not infringe anyone else\'s',
      'rights, and no other permission (label, publisher, co-writer,',
      'featured artist, sample owner) is needed for the uses above,',
      'except as disclosed here: _________________________________.',
      '',
      'ENDING IT: Either side may end this license early with',
      '______ days\' written notice. Uses already published in',
      'archives/clips before that date may remain up unless agreed',
      'otherwise here: ___________________________________________.',
      '',
      'No ownership transfers. No exclusivity unless written here:',
      '____________________________________________________________.',
      '',
      'Signed:',
      '',
      'Licensor: ____________________________  Date: ______________',
      'Licensee: ____________________________  Date: ______________',
      '',
      'Keep the signed copy with the track file. Note the license',
      'in the Coast Beacon Music tab "license note" field per track.'
    ].join('\n');
  }

  /* Duck math (pure, node-testable): duck to a fraction of the
     pre-duck volume, floored so it never goes fully silent
     unless the bed already was. */
  function duckTarget(preVolume, fraction) {
    var v = Math.max(0, Math.min(1, Number(preVolume) || 0));
    var f = fraction == null ? 0.2 : Math.max(0, Math.min(1, Number(fraction)));
    return Math.round(v * f * 1000) / 1000;
  }
  function validTrackUrl(u) {
    return typeof u === 'string' && /^https?:\/\/\S+$/i.test(u.trim());
  }

  function start(opts) {
    opts = opts || {};
    if (global.__cbMusic && !opts.force) return global.__cbMusic;
    var doc = global.document;
    if (!doc || !doc.body) return null;

    var saved = {};
    try { saved = JSON.parse(global.localStorage.getItem('cb_music_v1') || '{}'); } catch (e) {}
    function persist() {
      try {
        global.localStorage.setItem('cb_music_v1', JSON.stringify({
          volume: audio.volume, loop: audio.loop,
          title: titleInput.value, url: urlInput.value,
          licenseNote: noteInput.value
        }));
      } catch (e) {}
    }

    /* ---- tab / section shell ---- */
    var dock = doc.getElementById('dock');
    var page = doc.createElement('div');
    page.id = 'tab-music';
    if (dock) {
      page.className = 'tabpage';
      var tabs = doc.querySelector('#dock .tabs');
      if (tabs && !tabs.querySelector('[data-tab="music"]')) {
        var btn = doc.createElement('button');
        btn.dataset.tab = 'music'; btn.textContent = 'Music';
        btn.onclick = function () { if (typeof global.tab === 'function') global.tab('music'); };
        tabs.appendChild(btn);
      }
      dock.appendChild(page);
    } else {
      doc.body.appendChild(page);
    }

    var card = 'border:1px solid var(--edge,#33475e);border-radius:10px;padding:14px;' +
               'background:var(--panel,rgba(255,255,255,.03))';
    page.innerHTML =
      '<h3>Music — status + bed player</h3>' +
      '<p class="note">No bundled music, no synth beds. The player only plays a track ' +
      '<b>Luke supplies</b> (upload or URL) and only in <b>this control-room browser</b> — ' +
      'it does not put audio on the channel or into OBS. Routing a bed to air is a separate step.</p>' +

      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;margin:14px 0">' +

      /* 1 BMI */
      '<div style="' + card + '"><h3 style="margin-top:0">BMI — classification pending</h3>' +
      '<p class="note"><b style="color:#ff7a6b">DO NOT PAY BMI until Violet Cieri confirms ' +
      'in writing</b> how she classifies a sponsor-supported 24/7 <b>video</b> channel ' +
      '(Dec 11, 2026 research superseded the earlier revenue/hours forecast ask).</p>' +
      '<p class="note">Even then: BMI alone does not cover all songs — ASCAP, SESAC and GMR ' +
      'hold other catalogs, and the <b>recording</b> is a separate right from the song. ' +
      'No affordable blanket license for recognizable commercial songs under this channel ' +
      'was found Dec 11, 2026. Live365-style bundled licensing is audio-only and does ' +
      'not authorize laying that audio under Coast Beacon video.</p></div>' +

      /* 2 local artist */
      '<div style="' + card + '"><h3 style="margin-top:0">Local artists — direct license</h3>' +
      '<p class="note">Viable route: Coast artists who own their song <b>and</b> recording, ' +
      'under a signed written agreement <b>before</b> air, covering 24/7 sponsor-supported ' +
      'linear video, archives/replays, clips/promos, ducking/loops/edits, term + territory.</p>' +
      '<p class="note">Template below is a plain-language draft with blanks — not legal ' +
      'advice, and not enough if a label/publisher/co-writer/sample owner also holds rights.</p>' +
      '<button class="big" id="cb-music-template">Download license template (.txt)</button></div>' +

      /* 3 public domain */
      '<div style="' + card + '"><h3 style="margin-top:0">Pre-1926 public domain</h3>' +
      '<p class="note">U.S. sound recordings <b>first published in 1925 or earlier</b> are ' +
      'public domain (Dec 11, 2026 research). Verify <b>each specific recording/version</b>: ' +
      'a later re-recording, remaster, or edition can carry its own rights, the underlying ' +
      'song must also be clear, and non-U.S. rights can differ.</p>' +
      '<ul class="note" id="cb-music-pd" style="margin:8px 0;padding-left:18px"></ul>' +
      '<p class="note">Examples only — confirm the exact pressing/source date before air, ' +
      'and log it in the license note below.</p></div>' +

      /* 4 production beds */
      '<div style="' + card + '"><h3 style="margin-top:0">Production / generated beds</h3>' +
      '<p class="note">Dec 11, 2026 research — <b>verify current pricing and terms</b>:</p>' +
      '<ul class="note" style="margin:8px 0;padding-left:18px">' +
      '<li><b>Mubert</b> (for Streamers) — from <b>$14.99/month</b> as noted Dec 11, 2026.</li>' +
      '<li><b>SOUNDRAW</b> — around <b>$16.99/month list</b> as noted Dec 11, 2026.</li></ul>' +
      '<p class="note">Before relying on either, get <b>written confirmation</b> that the plan ' +
      'covers a sponsor-supported commercial 24/7 linear <b>video</b> channel, plus archives ' +
      'and clips. A streamer/audio-only plan may not. No purchase has been authorized here.</p></div>' +
      '</div>' +

      /* ---- player slot ---- */
      '<h3>Music bed player (Luke-supplied track only)</h3>' +
      '<p class="note" id="cb-music-now">Now playing: — nothing loaded —</p>' +
      '<div class="row" style="flex-wrap:wrap;align-items:flex-end">' +
      '<div><label>Upload audio file</label>' +
      '<input id="cb-music-file" type="file" accept="audio/*"></div>' +
      '<div style="flex:1;min-width:240px"><label>…or paste URL of a licensed track</label>' +
      '<input id="cb-music-url" type="url" placeholder="https://…" style="width:100%"></div>' +
      '<button id="cb-music-load-url">Load URL</button></div>' +
      '<div class="row" style="flex-wrap:wrap;align-items:center;margin-top:12px">' +
      '<button class="big" id="cb-music-play">▶ Play</button>' +
      '<button id="cb-music-duck">Duck local preview only</button>' +
      '<label style="display:flex;gap:6px;align-items:center"><input id="cb-music-loop" type="checkbox"> Loop</label>' +
      '<label style="display:flex;gap:8px;align-items:center;flex:1;min-width:180px">Volume ' +
      '<input id="cb-music-vol" type="range" min="0" max="100" value="70" style="flex:1">' +
      '<span id="cb-music-vol-label">70%</span></label></div>' +
      '<div class="row" style="flex-wrap:wrap;margin-top:12px">' +
      '<div style="flex:1;min-width:220px"><label>Track title / artist</label>' +
      '<input id="cb-music-title" type="text" placeholder="Title — Artist" style="width:100%"></div>' +
      '<div style="flex:2;min-width:260px"><label>License note (source, agreement, date — keep with the track)</label>' +
      '<input id="cb-music-note" type="text" ' +
      'placeholder="e.g. Local artist direct license signed 2026-12-__ / PD 1923 recording, source …" style="width:100%"></div></div>' +
      '<p class="note" style="margin-top:8px"><b>Duck is local-preview only — it does NOT duck anything on air.</b> ' +
      'The channel has no music-bed player for this tab to control, and a browser tab cannot route audio into OBS. ' +
      'To put a licensed bed on air: add the track as an OBS Media Source on the OBS machine and duck it there ' +
      '(OBS audio mixer / sidechain), or use a channel music scene if one is built later.</p>' +
      '<p class="note" id="cb-music-msg" style="margin-top:8px"></p>' +
      '<audio id="cb-music-audio" preload="metadata"></audio>';

    var $ = function (id) { return doc.getElementById(id); };
    var audio = $('cb-music-audio'), fileInput = $('cb-music-file'),
        urlInput = $('cb-music-url'), titleInput = $('cb-music-title'),
        noteInput = $('cb-music-note'), playBtn = $('cb-music-play'),
        duckBtn = $('cb-music-duck'), loopBox = $('cb-music-loop'),
        volSlider = $('cb-music-vol'), volLabel = $('cb-music-vol-label');

    var pdList = $('cb-music-pd');
    PD_EXAMPLES.forEach(function (ex) {
      var li = doc.createElement('li');
      li.textContent = '"' + ex.title + '" — ' + ex.artist + ' (' + ex.year + ')';
      pdList.appendChild(li);
    });

    function msg(m) { $('cb-music-msg').textContent = m || ''; }
    function nowLabel() {
      var t = titleInput.value.trim();
      $('cb-music-now').textContent = 'Now playing: ' +
        (audio.src ? (t || '(untitled track)') + (audio.paused ? ' — paused' : ' — playing')
                   : '— nothing loaded —') +
        (noteInput.value.trim() ? ' · License: ' + noteInput.value.trim() : ' · License note: (blank)');
    }

    /* restore saved slot settings (never the uploaded file itself —
       browsers cannot persist it; re-upload after a reload) */
    audio.volume = (typeof saved.volume === 'number') ? saved.volume : 0.7;
    audio.loop = !!saved.loop; loopBox.checked = audio.loop;
    titleInput.value = saved.title || '';
    urlInput.value = saved.url || '';
    noteInput.value = saved.licenseNote || '';
    volSlider.value = Math.round(audio.volume * 100);
    volLabel.textContent = volSlider.value + '%';
    if (saved.url && validTrackUrl(saved.url)) {
      audio.src = saved.url;
      msg('Restored last URL track (paused). Press Play when ready. Uploaded files do not survive a reload — re-upload those.');
    }
    nowLabel();

    var objectUrl = null;
    function setSource(src, label) {
      if (objectUrl && src !== objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
      audio.src = src;
      msg(label);
      nowLabel(); persist();
    }
    fileInput.onchange = function () {
      var f = fileInput.files && fileInput.files[0];
      if (!f) return;
      objectUrl = URL.createObjectURL(f);
      if (!titleInput.value.trim()) titleInput.value = f.name.replace(/\.[^.]+$/, '');
      setSource(objectUrl, 'Loaded uploaded file "' + f.name + '" (this browser only, not saved). ' +
        'Make sure the license note below covers it before it goes anywhere near air.');
    };
    $('cb-music-load-url').onclick = function () {
      var u = urlInput.value.trim();
      if (!validTrackUrl(u)) { msg('Paste a full http(s) URL to an audio file you are licensed to use.'); return; }
      setSource(u, 'Loaded URL track (paused). Press Play. If it will not play, the host may block ' +
        'hotlinking/CORS or the URL may not be a direct audio file.');
    };

    playBtn.onclick = function () {
      if (!audio.src) { msg('Nothing loaded — upload a file or load a URL first. This panel ships with no music.'); return; }
      if (audio.paused) {
        var p = audio.play();
        if (p && p.catch) p.catch(function (e) { msg('Playback failed: ' + e.message); });
      } else audio.pause();
    };
    audio.onplay = function () { playBtn.textContent = '⏸ Pause'; nowLabel(); };
    audio.onpause = function () { playBtn.textContent = '▶ Play'; nowLabel(); };
    audio.onended = function () { playBtn.textContent = '▶ Play'; nowLabel(); };
    audio.onerror = function () {
      if (audio.src) msg('Audio error — bad URL/file, unsupported format, or the host blocked it. Nothing is playing.');
      nowLabel();
    };

    /* volume + duck (fade, restore exact pre-duck level) */
    var ducked = false, preDuckVolume = null, fadeTimer = null;
    function fadeTo(target, done) {
      clearInterval(fadeTimer);
      var step = (target - audio.volume) / 10, n = 0;
      fadeTimer = setInterval(function () {
        n++;
        audio.volume = Math.max(0, Math.min(1, n >= 10 ? target : audio.volume + step));
        volSlider.value = Math.round(audio.volume * 100);
        volLabel.textContent = volSlider.value + '%';
        if (n >= 10) { clearInterval(fadeTimer); if (done) done(); }
      }, 40);
    }
    function setDuck(on) {
      if (on === ducked) return;
      ducked = on;
      if (on) {
        preDuckVolume = audio.volume;
        fadeTo(duckTarget(preDuckVolume, 0.2));
        duckBtn.textContent = 'Unduck local preview';
        msg('Local preview ducked to 20% — nothing on air changed. Tap Unduck to restore.');
      } else {
        fadeTo(preDuckVolume == null ? audio.volume : preDuckVolume, persist);
        duckBtn.textContent = 'Duck local preview only';
        msg('Local preview volume restored.');
      }
    }
    duckBtn.onclick = function () { setDuck(!ducked); };
    volSlider.oninput = function () {
      clearInterval(fadeTimer);
      audio.volume = Number(volSlider.value) / 100;
      volLabel.textContent = volSlider.value + '%';
      if (ducked) preDuckVolume = audio.volume; /* manual move while ducked = new restore point */
      persist();
    };
    loopBox.onchange = function () { audio.loop = loopBox.checked; persist(); };
    [titleInput, noteInput, urlInput].forEach(function (el) {
      el.oninput = function () { nowLabel(); persist(); };
    });

    /* template download — generated client-side, no server copy */
    $('cb-music-template').onclick = function () {
      var blob = new Blob([licenseTemplate()], { type: 'text/plain' });
      var a = doc.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'coast-beacon-local-artist-license-template.txt';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      msg('Template downloaded. Fill, sign, and file it before the track airs — it is a draft, not legal advice.');
    };

    var api = {
      audio: audio,
      play: function () { playBtn.onclick(); },
      pause: function () { audio.pause(); },
      duck: function () { setDuck(true); },
      unduck: function () { setDuck(false); },
      isDucked: function () { return ducked; },
      setVolume: function (v) {
        audio.volume = Math.max(0, Math.min(1, Number(v) || 0));
        volSlider.value = Math.round(audio.volume * 100);
        volLabel.textContent = volSlider.value + '%'; persist();
      },
      loadUrl: function (u) { urlInput.value = u; $('cb-music-load-url').onclick(); },
      nowPlaying: function () {
        return { src: audio.src || null, title: titleInput.value,
                 licenseNote: noteInput.value, paused: audio.paused,
                 volume: audio.volume, loop: audio.loop, ducked: ducked };
      }
    };
    global.__cbMusic = api;
    return api;
  }

  var api = { start: start, licenseTemplate: licenseTemplate,
              duckTarget: duckTarget, validTrackUrl: validTrackUrl,
              PD_EXAMPLES: PD_EXAMPLES };
  global.CoastBeaconMusic = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global.document) {
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
