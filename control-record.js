/* ============================================================
   Coast Beacon — RECORD PREVIEW (module 17, control)
   Snippet only: does NOT edit control.html. Auto-starts,
   injects a "Record" section into #tab-cues (else Settings).
   Integration: <script src="control-record.js"></script>

   Records the PREVIEW (or LIVE monitor) video element with
   MediaRecorder -> downloadable .webm. Works only where the
   video element is reachable: same-origin iframe (24cast.html
   on the same Pages site — yes) with a playing <video>.
   HONEST LIMITS:
   - Cross-origin iframe content cannot be captured at all
     (browser security) — no workaround in-page. Use OBS.
   - Scenes with no <video> (radar/maps/graphics) record
     nothing here; canvas scenes inside the iframe are not
     captured either. This is a clip-grabber for video scenes
     (Coast Checks, sponsor spots, Congress), not a program
     recorder. OBS recording is the real one: OBS-RECORDING.md.
   - Audio: captured only if the element is unmuted and the
     browser allows captureStream audio; program monitor is
     force-muted by control.html, so LIVE-monitor clips are
     silent. Preview clips carry preview audio if unmuted.
   ============================================================ */
(function (global) {
  'use strict';
  function start(opts) {
    opts = opts || {};
    if (global.__cbRecord && !opts.force) return global.__cbRecord;
    var doc = global.document;
    if (!doc || !doc.body) return null;
    var host = doc.getElementById('tab-cues') || doc.getElementById('tab-settings') || doc.body;
    var sec = doc.createElement('div'); sec.id = 'cb-record-sec';
    sec.innerHTML =
      '<h3>Record preview clip</h3>' +
      '<p class="note">Grabs the playing video in Preview (or the LIVE monitor — silent, it is force-muted) ' +
      'as a downloadable .webm. Video scenes only; graphics/radar scenes and cross-origin embeds cannot be ' +
      'captured in-page — OBS records the real program (see OBS-RECORDING.md).</p>' +
      '<div class="row" style="flex-wrap:wrap"><button class="big" id="cb-rec-start">● Record preview</button>' +
      '<button id="cb-rec-live">● Record LIVE monitor</button>' +
      '<button id="cb-rec-stop" disabled>■ Stop + download</button></div>' +
      '<p class="note" id="cb-rec-msg" style="margin-top:8px">Not recording.</p>';
    host.appendChild(sec);
    var $ = function (id) { return doc.getElementById(id); };
    var rec = null, chunks = [], startedAt = 0, tick = null, label = '';
    function msg(m) { $('cb-rec-msg').textContent = m; }
    function findVideo(frameId) {
      var f = doc.getElementById(frameId);
      if (!f) return { error: 'Monitor iframe not found.' };
      var d;
      try { d = f.contentDocument; } catch (e) { d = null; }
      if (!d) return { error: 'Cannot reach inside that monitor (cross-origin or not loaded). Load it first; if it is a cross-origin embed, use OBS.' };
      var vids = Array.prototype.slice.call(d.querySelectorAll('video'));
      var playing = vids.filter(function (v) { return !v.paused && v.readyState >= 2; });
      var v = playing[0];
      if (!v) return { error: 'No PLAYING video in that monitor right now (paused/graphics/radar scene?). Nothing to record here — OBS captures everything.' };
      return { video: v };
    }
    function begin(frameId, lbl) {
      if (rec) { msg('Already recording — Stop first.'); return; }
      if (!global.MediaRecorder) { msg('MediaRecorder not supported in this browser (Safari older versions). Use OBS.'); return; }
      var found = findVideo(frameId);
      if (found.error) { msg(found.error); return; }
      var stream;
      try {
        stream = found.video.captureStream ? found.video.captureStream()
               : found.video.mozCaptureStream && found.video.mozCaptureStream();
      } catch (e) { stream = null; }
      if (!stream) { msg('captureStream blocked for this video (cross-origin media). Use OBS.'); return; }
      var mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        .filter(function (m) { return MediaRecorder.isTypeSupported(m); })[0] || '';
      chunks = []; label = lbl; startedAt = Date.now();
      try { rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); }
      catch (e) { msg('Recorder failed to start: ' + e.message); rec = null; return; }
      rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = finish;
      rec.onerror = function (e) { msg('Recorder error: ' + ((e.error && e.error.message) || 'unknown')); };
      try { stream.getVideoTracks().forEach(function (t) {
        t.addEventListener('ended', function () { if (rec) rec.stop(); }); }); } catch (e) {}
      rec.start(1000);
      setTimeout(function () { if (rec) { msg('10-minute cap reached — stopping + downloading.'); rec.stop(); } }, 600000);
      $('cb-rec-stop').disabled = false;
      $('cb-rec-start').disabled = true; $('cb-rec-live').disabled = true;
      tick = setInterval(function () {
        var s = Math.round((Date.now() - startedAt) / 1000);
        var mb = chunks.reduce(function (a, c) { return a + c.size; }, 0) / 1048576;
        msg('● Recording ' + label + ' — ' + Math.floor(s / 60) + ':' +
            String(s % 60).padStart(2, '0') + ' · ' + mb.toFixed(1) + ' MB');
      }, 500);
      msg('● Recording ' + label + '…');
    }
    function finish() {
      clearInterval(tick);
      $('cb-rec-stop').disabled = true;
      $('cb-rec-start').disabled = false; $('cb-rec-live').disabled = false;
      var blob = new Blob(chunks, { type: 'video/webm' });
      rec = null;
      if (!blob.size) { msg('Recording produced no data (video may have stopped). Try again while it plays.'); return; }
      var a = doc.createElement('a');
      var stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      a.href = URL.createObjectURL(blob);
      a.download = 'coast-beacon-' + label + '-' + stamp + '.webm';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 8000);
      msg('Downloaded ' + a.download + ' (' + (blob.size / 1048576).toFixed(1) + ' MB).');
    }
    $('cb-rec-start').onclick = function () { begin('pvwframe', 'preview'); };
    $('cb-rec-live').onclick = function () { begin('pgmframe', 'live-monitor'); };
    $('cb-rec-stop').onclick = function () { if (rec) rec.stop(); };
    var api = { begin: begin, stop: function () { if (rec) rec.stop(); },
      recording: function () { return !!rec; } };
    global.__cbRecord = api;
    return api;
  }
  var api = { start: start };
  global.CoastBeaconRecord = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global.document) {
    /* scripts sit at end of <body>: dock/body already parsed, start now;
       if loaded in <head>, start() returns null and we retry on DCL */
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
