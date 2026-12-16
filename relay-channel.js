/* ============================================================
   Coast Beacon — INSTANT RELAY (channel side) + program meter
   + master mute.  Luke, Dec 12 2026: "add instant control +
   program audio meters/mute."

   Transport: ntfy.sh pub/sub. Control room POSTs a JSON envelope
   to https://ntfy.sh/<topic>; this page subscribes via
   EventSource https://ntfy.sh/<topic>/sse (WebSocket fallback
   wss://ntfy.sh/<topic>/ws if SSE never opens — WS is not
   subject to CORS). Commands apply in <2s instead of the
   control.json publish+poll lag (30-90s). control.json remains
   the fallback for every command: this module dedupes by
   command id against the existing poll (ctlCmdSeen /
   localStorage cc24_ctl_cmd), so whichever path lands first
   wins and the other is ignored.

   Locks still outrank relay: cut/video commands are handed to
   the channel's own ctlPending + ctlTry(), the exact queue the
   control.json poll uses, so severe-warning break-in and
   Congress/gov live-lock queue relay TAKEs exactly like polled
   ones (5 min, then drop). Relay is a faster wire, not a
   higher authority.

   Topic: learned from control.json state.relayTopic (fed to
   window.__controlState by ctlPoll) and cached in localStorage
   cc24_relay_topic. The topic IS the password on public ntfy —
   and control.json lives in a PUBLIC repo, so anyone who reads
   the repo can publish to the topic. That is the accepted
   tradeoff for zero-signup instant control; mitigations here:
   strict command-shape validation (allowlists below), freshness
   window, dedupe, and the locks above. Worst case for a
   stranger with the topic: they can cut scenes / mute / fire a
   cue until Luke rotates the topic in Settings (one tap;
   channel relearns via poll). They cannot run code, read the
   GitHub token, or touch files. See README.md.

   Up-topic <topic>-up: sponsor airings + state changes always;
   audio level ~2/s ONLY while a meter lease from the control
   room is active, with a per-lease message budget. Why: free
   public ntfy.sh allows 250 messages/day/IP (burst 60, refill
   1/5s). 2/s forever = 172,800/day and would 429 the command
   path too (same IP quota when control + channel share a
   network). Budget default 110 level msgs/lease (~55s at 2/s),
   sponsor/state/ack bypass the budget but obey 429 backoff.
   Self-hosted ntfy (Settings -> relay server URL) removes the
   limit: set levelBudget:0 for unlimited. See README math.

   Metering honesty: WebAudio analyser is attached ONLY when
   (a) AudioContext is actually running (attaching while
   suspended would silence program audio — never risk it),
   (b) the element's currentSrc is same-origin/blob/data
   (cross-origin media through MediaElementSource outputs
   silence in browsers — attaching would mute the broadcast),
   (c) the element is not muted-by-design (cam/NASA/NOAA).
   Otherwise level reports playing/muted state only,
   meter:'state-only', db:null. No fake levels, ever.

   Preview/iframe safety: relay is OFF in ?preview= mode and
   when embedded in an iframe (control-room monitors/thumbnails
   must not consume quota or double-publish), unless ?relay=1.
   OBS browser source + TV browser are top-level: relay on.

   Integration: load AFTER the main channel script, then
   CoastBeaconRelayChannel.start(). See README.md.
   ============================================================ */
(function (global) {
  'use strict';

  var TOPIC_RE = /^[A-Za-z0-9_-]{16,64}$/;
  var VIDEO_RE = /^[A-Za-z0-9][A-Za-z0-9._\/-]*\.mp4$/i;
  var CUE_RE = /^cues\/[a-z0-9-]+\.mp3$/;
  /* Luke Dec 14 4:50 AM: ALL video scenes muted except sponsor
     spots, Coast Checks, intro VO, cues/sound bites, live speech
     (Congress/gov/NASA TV). Every pdvid clip scene + cams + Earth
     film is muted-by-design; the audio board must never re-unmute
     them on its 1s sweep. Generic class check covers future clip
     scenes (Snow/Ida/etc.) without listing each id. */
  var DESIGN_MUTED = { camvideo: 1, nasavid: 1, noaavid: 1, coastvid: 1,
    cruisinvid: 1, tunnelsvid: 1, july4vid: 1, mardigras26vid: 1,
    mg25vid: 1, newyearvid: 1, adventuresvid: 1, issvid: 1 };
  function isDesignMuted(el) {
    if (!el) return false;
    if (el.id && DESIGN_MUTED[el.id]) return true;
    if (el.classList && el.classList.contains('pdvid')) return true;
    if (el.id === 'ctlvid' && el.dataset && el.dataset.cbMuted === '1') return true;
    if (el.closest && el.closest('.camcell')) return true;
    return false;
  }
  var CMD_TYPES = { cut: 1, video: 1, hold: 1, release: 1, resume: 1, camera: 1, slate: 1, skip: 1, queueVideo: 1, queueCamera: 1, queueRemove: 1, queueClear: 1, queueMove: 1, cueSet: 1, deleteVideo: 1, broadcast: 1 };
  var CAM_ACTIONS = { show: 1, hide: 1, mute: 1, unmute: 1, name: 1, reset: 1 };
  var LT_STYLES = { beacon: 1, viper: 1, gulfx: 1, minimal: 1 };

  /* ==== MQTT fallback transport (Dec 14 2026) ====
     ntfy appears blocked/dead on Luke's OBS path (TAKE sent, no
     ack). Dual-publish/subscribe via public MQTT-over-WSS brokers
     (EMQX, then HiveMQ). Same signed envelopes, channel dedupes
     by env id, so dual delivery is harmless. Minimal MQTT 3.1.1
     QoS0 client — no library. */
  var CB_MQTT_BROKERS = ['wss://broker.emqx.io:8084/mqtt',
                         'wss://broker.hivemq.com:8884/mqtt'];
  function cbMqttClient(topics, onPayload, onState) {
    var ws = null, brokerIdx = 0, connected = false, closed = false;
    var queue = [], pingTimer = null, retryTimer = null, backoff = 1000;
    function encLen(n) { var o = []; do { var b = n % 128; n = Math.floor(n / 128);
      if (n > 0) b |= 128; o.push(b); } while (n > 0); return o; }
    function encStr(s) { var b = cbUtf8(s);
      return [Math.floor(b.length / 256), b.length % 256].concat(
        Array.prototype.slice.call(b)); }
    function packet(type, body) {
      return new Uint8Array([type].concat(encLen(body.length), body)); }
    function send(bytes) { if (ws && ws.readyState === 1) ws.send(bytes); }
    function publish(topic, payload) {
      var body = encStr(topic).concat(
        Array.prototype.slice.call(cbUtf8(payload)));
      var p = packet(0x30, body);
      if (connected) send(p);
      else { queue.push(p); if (queue.length > 20) queue.shift(); }
    }
    function connect() {
      if (closed || typeof WebSocket === 'undefined') return;
      var url = CB_MQTT_BROKERS[brokerIdx % CB_MQTT_BROKERS.length];
      try { ws = new WebSocket(url, ['mqtt']); } catch (e) { retry(); return; }
      ws.binaryType = 'arraybuffer';
      var opened = false;
      ws.onopen = function () {
        opened = true;
        var cid = 'cb-' + Math.random().toString(16).slice(2, 14);
        var body = encStr('MQTT').concat([4, 2, 0, 60], encStr(cid));
        send(packet(0x10, body));
      };
      ws.onmessage = function (ev) {
        var buf = new Uint8Array(ev.data), pos = 0;
        while (pos < buf.length) {
          var type = buf[pos] >> 4, mul = 1, len = 0, b;
          var p = pos + 1;
          do { b = buf[p++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
          var end = p + len;
          if (type === 2) { /* CONNACK */
            if (buf[p + 1] !== 0) { try { ws.close(); } catch (e) {} return; }
            connected = true; backoff = 1000;
            var sub = [0, 1];
            topics.forEach(function (t) { sub = sub.concat(encStr(t), [0]); });
            send(packet(0x82, sub));
            queue.forEach(send); queue = [];
            if (onState) onState(true, url);
            clearInterval(pingTimer);
            pingTimer = setInterval(function () {
              send(new Uint8Array([0xc0, 0])); }, 30000);
          } else if (type === 3) { /* PUBLISH QoS0 */
            var tl = buf[p] * 256 + buf[p + 1];
            var payload = buf.slice(p + 2 + tl, end);
            try { onPayload(new TextDecoder().decode(payload)); } catch (e) {}
          }
          pos = end;
        }
      };
      ws.onerror = function () { try { ws.close(); } catch (e) {} };
      ws.onclose = function () {
        connected = false; clearInterval(pingTimer);
        if (onState) onState(false, url);
        if (!opened) brokerIdx++; /* try next broker */
        retry();
      };
    }
    function retry() {
      if (closed) return;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(connect, backoff);
      backoff = Math.min(30000, backoff * 2);
    }
    connect();
    return { publish: publish,
             isConnected: function () { return connected; },
             close: function () { closed = true;
               clearTimeout(retryTimer); clearInterval(pingTimer);
               if (ws) try { ws.close(); } catch (e) {} } };
  }
  function now() { return Date.now(); }
  function clamp01(x, dflt) {
    var n = Number(x);
    if (!isFinite(n)) return dflt;
    return Math.max(0, Math.min(1, n));
  }
  function cleanText(s, max) {
    return String(s == null ? '' : s).replace(/[<>\u0000-\u001f]/g, '').slice(0, max || 80);
  }
  function rand6() {
    try {
      var a = new Uint8Array(4); (global.crypto || {}).getRandomValues
        ? global.crypto.getRandomValues(a)
        : a.forEach(function (_, i) { a[i] = Math.floor(Math.random() * 256); });
      return Array.prototype.map.call(a, function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('');
    } catch (e) { return Math.floor(Math.random() * 1e9).toString(36); }
  }
  function envId() { return now() + '-' + rand6(); }
  /* strip prototype-polluting keys from relayed state patches */
  function sanitize(obj, depth) {
    if (typeof obj === 'string') return obj.slice(0, 20000); /* r5: oversize strings capped */
    if (!obj || typeof obj !== 'object') return obj;
    if (depth > 6) return null; /* r5: was returning the raw subtree unsanitized */
    if (Array.isArray(obj)) return obj.slice(0, 50).map(function (v) { return sanitize(v, depth + 1); });
    var out = {};
    Object.keys(obj).slice(0, 60).forEach(function (k) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
      out[k] = sanitize(obj[k], depth + 1);
    });
    return out;
  }

  /* Built-in default topic (Dec 12 2026): subscribes on load with
     zero setup. Same topic in relay-control.js. Obscurity only
     (public page); cached/learned rotated topic wins. Commands
     shape-validated below; warning/Congress locks outrank. */
  var OLD_DEFAULT_TOPIC = 'cb-fb7f18ea1aa3c2d61abd253929ece725';
  var DEFAULT_TOPIC = 'cb-e37d4688a03b6ddeb8d6459a2c22a132'; /* rotated Dec 13 2026 */
var CB_SIGN_KEY = '7445cee2' + '069c423608eda1a3' + '5a153a05fd413e0e' + '463eeecb';
/* HMAC-SHA256 (sync, no WebCrypto dependency — OBS/http safe).
   Key is embedded in BOTH public pages, so this is bar-raising,
   not real authentication: it stops topic-only/generic-ntfy
   abuse and replay, not anyone who reads the page source. */
function cbSha256(bytes){var K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
var H=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
var l=bytes.length,bitLen=l*8,total=((l+9+63)>>6)<<6,b=new Uint8Array(total);
b.set(bytes);b[l]=0x80;
b[total-4]=(bitLen>>>24)&255;b[total-3]=(bitLen>>>16)&255;b[total-2]=(bitLen>>>8)&255;b[total-1]=bitLen&255;
var w=new Int32Array(64),i,t;
function rr(x,n){return (x>>>n)|(x<<(32-n));}
for(var off=0;off<total;off+=64){
for(i=0;i<16;i++)w[i]=(b[off+i*4]<<24)|(b[off+i*4+1]<<16)|(b[off+i*4+2]<<8)|b[off+i*4+3];
for(i=16;i<64;i++){var s0=rr(w[i-15],7)^rr(w[i-15],18)^(w[i-15]>>>3),s1=rr(w[i-2],17)^rr(w[i-2],19)^(w[i-2]>>>10);
w[i]=(w[i-16]+s0+w[i-7]+s1)|0;}
var a=H[0],bb=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
for(i=0;i<64;i++){var S1=rr(e,6)^rr(e,11)^rr(e,25),ch=(e&f)^(~e&g),t1=(h+S1+ch+K[i]+w[i])|0,
S0=rr(a,2)^rr(a,13)^rr(a,22),mj=(a&bb)^(a&c)^(bb&c),t2=(S0+mj)|0;
h=g;g=f;f=e;e=(d+t1)|0;d=c;c=bb;bb=a;a=(t1+t2)|0;}
H[0]=(H[0]+a)|0;H[1]=(H[1]+bb)|0;H[2]=(H[2]+c)|0;H[3]=(H[3]+d)|0;
H[4]=(H[4]+e)|0;H[5]=(H[5]+f)|0;H[6]=(H[6]+g)|0;H[7]=(H[7]+h)|0;}
var out=new Uint8Array(32);
for(i=0;i<8;i++){out[i*4]=(H[i]>>>24)&255;out[i*4+1]=(H[i]>>>16)&255;out[i*4+2]=(H[i]>>>8)&255;out[i*4+3]=H[i]&255;}
return out;}
function cbUtf8(s){if(typeof TextEncoder!=='undefined')return new TextEncoder().encode(s);
var u=unescape(encodeURIComponent(s)),a=new Uint8Array(u.length);
for(var i=0;i<u.length;i++)a[i]=u.charCodeAt(i);return a;}
function cbHmacHex(keyStr,msgStr){
var key=cbUtf8(keyStr);if(key.length>64)key=cbSha256(key);
var ipad=new Uint8Array(64),opad=new Uint8Array(64),i;
for(i=0;i<64;i++){var kb=i<key.length?key[i]:0;ipad[i]=kb^0x36;opad[i]=kb^0x5c;}
var msg=cbUtf8(msgStr),inner=new Uint8Array(64+msg.length);
inner.set(ipad);inner.set(msg,64);
var ih=cbSha256(inner),outer=new Uint8Array(96);
outer.set(opad);outer.set(ih,64);
var oh=cbSha256(outer),hex='';
for(i=0;i<32;i++)hex+=('0'+oh[i].toString(16)).slice(-2);
return hex;}
function cbCanon(v){if(v===null||typeof v!=='object')return JSON.stringify(v);
if(Array.isArray(v))return '['+v.map(cbCanon).join(',')+']';
return '{'+Object.keys(v).sort().map(function(k){return JSON.stringify(k)+':'+cbCanon(v[k]);}).join(',')+'}';}
  function verifyEnv(env) {
    if (!env || typeof env.sig !== 'string' || !/^[0-9a-f]{64}$/.test(env.sig)) return false;
    var copy = {};
    Object.keys(env).forEach(function (k) { if (k !== 'sig') copy[k] = env[k]; });
    /* Dec 14 diag: canonical (sorted-key) signing first so any key-order
       mangling in transit cannot break verification; legacy order second
       so older cached control pages still verify. */
    var cands = [cbHmacHex(CB_SIGN_KEY, cbCanon(copy)),
                 cbHmacHex(CB_SIGN_KEY, JSON.stringify(copy))];
    for (var c = 0; c < cands.length; c++) {
      var diff = 0;
      for (var i = 0; i < 64; i++) diff |= cands[c].charCodeAt(i) ^ env.sig.charCodeAt(i);
      if (diff === 0) return true;
    }
    return false;
  }
  /* statePatch allowlist (Dec 13): relay may never move the topic,
     server, alert topic, or persistence-only keys — those only ever
     arrive via the control.json poll (GitHub-token path). */
  var PATCH_KEYS = { updated:1, overlays:1, lowerThird:1, ticker:1, tickerText:1,
    breakingText:1, clock:1, slate:1, cue:1, camera:1, replay:1, schedule:1,
    scoreboard:1, shoutout:1, countdown:1, wxAlert:1, featuredComment:1, graphic:1,
    sponsorCard:1, sponsorNext:1, sponsor:1, rundown:1, adSchedule:1,
    alerts:1, audienceLease:1, masterMute:1, audioBoard:1, musicBed:1 };

  function start(opts) {
    opts = opts || {};
    var doc = opts.document || global.document;
    var fetchFn = opts.fetch || global.fetch;
    var ES = opts.EventSource || global.EventSource;
    var WS = opts.WebSocket || global.WebSocket;
    var server = String(opts.server || 'https://ntfy.sh').replace(/\/+$/, '');
    var log = opts.log || function () {};
    var levelMs = Math.max(100, opts.levelMs || 500);          /* ~2/s */
    var levelBudget = opts.levelBudget == null ? 110 : opts.levelBudget; /* 0 = unlimited */
    var ackEnabled = opts.ack !== false;

    /* ---- preview / iframe gate ---- */
    var qs = '';
    try { qs = global.location.search || ''; } catch (e) {}
    var isPreview = /[?&]preview=/.test(qs);
    var isFramed = false;
    try { isFramed = global.top !== global.self; } catch (e) { isFramed = true; }
    if (!opts.force && (isPreview || isFramed) && !/[?&]relay=1/.test(qs)) {
      log('[relay] off (preview/iframe)');
      return { active: false, reason: isPreview ? 'preview' : 'iframe' };
    }

    /* ---- hooks into channel globals (script-level let/const/function
       bindings are visible by bare name to later scripts; every access
       is typeof-guarded so a renamed global degrades, never throws) ---- */
    function g(name) {
      try { return eval('typeof ' + name + " !== 'undefined' ? " + name + ' : undefined'); }
      catch (e) { return undefined; }
    }
    function setG(name, val) {
      try { eval(name + ' = val'); return true; } catch (e) { return false; }
    }
    var hooks = opts.hooks || {};
    function sceneAllowlist() {
      if (hooks.scenes) return hooks.scenes;
      var s = g('scenes'), cc = g('CC_SCENES');
      var list = [];
      if (Array.isArray(s)) list = list.concat(s);
      if (Array.isArray(cc)) list = list.concat(cc);
      return list;
    }
    function airportAllowlist() {
      var a = g('FD_AIRPORTS');
      return Array.isArray(a) ? a : ['KGPT', 'KMSY', 'KPNS', 'KMOB', 'KVPS', 'KECP', 'KBTR', 'KJAN'];
    }

    var topic = null, transport = null, es = null, ws = null;
    var backoffMs = 1000, reconnectTimer = null, watchdogTimer = null, lastEventAt = 0;
    var sseFailures = 0, stopped = false;
    var seenEnv = {}, seenOrder = [];
    var masterMuted = false, masterMuteAt = 0;
    /* digital audio board (Luke, Dec 14 2026): program/cues/music/master */
    var board = { program:{vol:1,mute:false,solo:false},
      cues:{vol:0.9,mute:false,solo:false}, music:{vol:1,mute:false,solo:false},
      master:{vol:1,mute:false}, at:0 };
    try { var _bs = JSON.parse(global.localStorage.getItem('cc24_audio_board') || 'null');
      if (_bs) board = _bs; } catch (e) {}
    function boardChan(el) {
      if (el === relayCueAudio || el === g('ctlCueAudio')) return 'cues';
      if (el.id === 'spvid' || el.id === 'introvid' || el.id === 'musicbed' || el === musicBedAudio) return 'music';
      return 'program';
    }
    function boardGain(ch) {
      var anySolo = board.program.solo || board.cues.solo || board.music.solo;
      if (masterMuted || board.master.mute || board[ch].mute) return 0;
      if (anySolo && !board[ch].solo) return 0;
      return Math.max(0, Math.min(1, board[ch].vol)) *
             Math.max(0, Math.min(1, board.master.vol));
    }
    function applyBoard() {
      allMedia().forEach(function (el) {
        try {
          if (isDesignMuted(el)) { el.muted = true; return; }
          var gain = boardGain(boardChan(el));
          el.volume = gain;
          if (gain === 0) el.muted = true;
          else if (!el.paused && !el.ended) {
            var sc = el.closest ? el.closest('.scene') : null;
            if (!sc || sc.classList.contains('on')) el.muted = false;
          }
        } catch (e) {}
      });
    }
    function setBoard(b) {
      if (!b || typeof b !== 'object') return false;
      var at = Number(b.at) || now();
      if (at < board.at) return false;
      ['program','cues','music'].forEach(function (ch) {
        var c = b[ch] || {};
        board[ch] = { vol: clamp01(c.vol, board[ch].vol),
          mute: !!c.mute, solo: !!c.solo };
      });
      var m = b.master || {};
      board.master = { vol: clamp01(m.vol, board.master.vol), mute: !!m.mute };
      board.at = at;
      try { global.localStorage.setItem('cc24_audio_board', JSON.stringify(board)); } catch (e) {}
      applyBoard();
      publishState({ reason: 'audio-board' });
      return true;
    }
    /* CC0 music bed: single track, or nonstop shuffle/order autoplay
       over music-library.json (Luke, Dec 14 2026 — channel runs 24/7).
       Queue lives channel-side so it survives control closing; state
       persists across OBS refresh. Only music/*.mp3 library files. */
    var musicMode = null, musicQueue = [], musicLib = null,
        musicNow = null, musicErrStreak = 0;
    function musicAudio() {
      if (!musicBedAudio) {
        musicBedAudio = new global.Audio(); musicBedAudio.id = 'musicbed';
        musicBedAudio.style.display = 'none';
        try { doc.body.appendChild(musicBedAudio); } catch (e) {}
        musicBedAudio.addEventListener('ended', function () {
          if (musicMode) musicNext();
        });
        musicBedAudio.addEventListener('error', function () {
          if (musicMode && ++musicErrStreak < 12) setTimeout(musicNext, 800);
        });
        musicBedAudio.addEventListener('playing', function () { musicErrStreak = 0; });
      }
      return musicBedAudio;
    }
    function musicPlayFile(file, title, loop) {
      var a = musicAudio();
      if (a.getAttribute('src') !== file) a.src = file;
      a.loop = !!loop;
      a.volume = boardGain('music');
      a.muted = boardGain('music') === 0;
      musicNow = { file: file, title: title || file };
      var pr = a.play(); if (pr && pr.catch) pr.catch(function () {});
      try { global.localStorage.setItem('cc24_music_bed', JSON.stringify(
        { playing: true, mode: musicMode, file: file, title: musicNow.title,
          loop: !!loop, at: musicBedAt })); } catch (e) {}
      publishState({ reason: 'music', music: musicState() });
    }
    function musicState() {
      return { mode: musicMode, title: musicNow ? musicNow.title : null,
               file: musicNow ? musicNow.file : null,
               queueLeft: musicQueue.length,
               library: musicLib ? musicLib.length : 0 };
    }
    function musicRefill() {
      if (!musicLib || !musicLib.length) return;
      musicQueue = musicLib.slice();
      if (musicMode === 'shuffle') {
        for (var i = musicQueue.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1));
          var t = musicQueue[i]; musicQueue[i] = musicQueue[j]; musicQueue[j] = t;
        }
        /* never repeat the track that just ended across a reshuffle */
        if (musicNow && musicQueue.length > 1 && musicQueue[0].file === musicNow.file) {
          var t2 = musicQueue[0]; musicQueue[0] = musicQueue[1]; musicQueue[1] = t2;
        }
      }
    }
    function musicNext() {
      if (!musicMode) return;
      if (!musicQueue.length) musicRefill();
      var t = musicQueue.shift();
      if (t) musicPlayFile(t.file, t.title, false);
    }
    function musicStartMode(mode) {
      musicMode = mode;
      var begin = function () { musicRefill(); musicNext(); };
      if (musicLib && musicLib.length) { begin(); return; }
      fetch('music-library.json?t=' + Date.now()).then(function (r) { return r.json(); })
        .then(function (j) {
          musicLib = (j.tracks || []).filter(function (t) {
            return /^music\/[a-z0-9-]+\.mp3$/.test(String(t.file || ''));
          });
          begin();
        }).catch(function () {});
    }
    function setMusicBed(m) {
      if (!m || typeof m !== 'object') return false;
      var at = Number(m.at) || now();
      if (at < musicBedAt) return false;
      musicBedAt = at;
      if (!m.playing) {
        musicMode = null; musicQueue = []; musicNow = null;
        try { global.localStorage.setItem('cc24_music_bed', JSON.stringify(m)); } catch (e) {}
        if (musicBedAudio) try { musicBedAudio.pause(); } catch (e) {}
        publishState({ reason: 'music', music: musicState() });
        return true;
      }
      if (m.action === 'next') { if (musicMode) musicNext(); return true; }
      if (m.mode === 'shuffle' || m.mode === 'order') { musicStartMode(m.mode); return true; }
      if (!/^music\/[a-z0-9-]+\.mp3$/.test(String(m.file || ''))) return false;
      musicMode = null; musicQueue = [];
      musicPlayFile(m.file, m.title, m.loop !== false);
      return true;
    }
    try { var _mb = JSON.parse(global.localStorage.getItem('cc24_music_bed') || 'null');
      if (_mb && _mb.playing) setTimeout(function () { setMusicBed(_mb); }, 1500); } catch (e) {}
    var leaseUntil = 0, leaseLevelSent = 0, upBlockedUntil = 0;
    var relayCueAudio = null;
    var musicBedAudio = null, musicBedAt = 0;
    var stats = { rx: 0, applied: 0, rejected: 0, deduped: 0, upSent: 0, up429: 0, reconnects: 0 };
    var mqtt = null, mqttUp = false;
    function mqttStart() {
      if (mqtt || !topic) return;
      mqtt = cbMqttClient(
        ['coastbeacon/' + topic, 'coastbeacon/' + DEFAULT_TOPIC],
        function (payload) {
          lastEventAt = now();
          if (payload.length > 3900) { stats.rejected++; return; }
          try { handleEnvelope(JSON.parse(payload)); } catch (e) {}
        },
        function (up) { mqttUp = up;
          if (up) { log('[relay] MQTT connected'); publishState({ reason: 'hello-mqtt' }); publishDiag('mqtt-up'); } });
    }

    try { /* replay dedupe survives an OBS source refresh */
      (JSON.parse(global.localStorage.getItem('cc24_relay_seen') || '[]') || [])
        .slice(-100).forEach(function (id) { seenEnv[id] = 1; seenOrder.push(id); });
    } catch (e) {}
    function rememberEnv(id) {
      if (seenEnv[id]) return false;
      seenEnv[id] = 1; seenOrder.push(id);
      if (seenOrder.length > 300) delete seenEnv[seenOrder.shift()];
      try {
        global.localStorage.setItem('cc24_relay_seen',
          JSON.stringify(seenOrder.slice(-100)));
      } catch (e) {}
      return true;
    }

    /* ================= up-topic publish ================= */
    /* Daily cap for sponsor/state/hello up-traffic (acks + levels have
       their own rules): a sponsor pass every rotation could otherwise
       eat the whole 250/day free quota and 429 the command path. */
    var upDailyCap = opts.upDailyCap == null ? 80 : opts.upDailyCap;
    function upDailyOk(kind) {
      if (upDailyCap <= 0 || (kind !== 'sponsor' && kind !== 'state' && kind !== 'proof')) return true;
      try {
        var day = new Date().toDateString();
        var rec = JSON.parse(global.localStorage.getItem('cc24_relay_up_day') || '{}');
        if (rec.day !== day) rec = { day: day, count: 0 };
        if (rec.count >= upDailyCap) return false;
        rec.count++;
        global.localStorage.setItem('cc24_relay_up_day', JSON.stringify(rec));
        return true;
      } catch (e) { return true; }
    }
    function publishUp(env, isLevel) {
      if (!topic || !fetchFn) return Promise.resolve(false);
      if (now() < upBlockedUntil) return Promise.resolve(false);
      if (!upDailyOk(env.kind)) return Promise.resolve(false);
      if (isLevel && levelBudget > 0 && leaseLevelSent >= levelBudget) return Promise.resolve(false);
      env.v = 1; env.id = env.id || envId(); env.at = env.at || now();
      var body = JSON.stringify(env);
      if (body.length > 3900) return Promise.resolve(false); /* ntfy 4096B cap */
      if (isLevel) leaseLevelSent++;
      if (mqtt && env.kind !== 'level') {
        mqtt.publish('coastbeacon/' + topic + '-up', body);
        if (topic !== DEFAULT_TOPIC && (env.kind === 'ack' || env.kind === 'state' || env.kind === 'diag'))
          mqtt.publish('coastbeacon/' + DEFAULT_TOPIC + '-up', body);
      }
      /* Dec 14 self-heal: ack/state also to built-in topic's up feed
         when this page cached a different (rotated) topic. */
      if (topic !== DEFAULT_TOPIC && (env.kind === 'ack' || env.kind === 'state' || env.kind === 'diag')) {
        fetchFn(server + '/' + DEFAULT_TOPIC + '-up', { method: 'POST', body: body,
          headers: { 'Content-Type': 'text/plain' } }).catch(function () {});
      }
      return fetchFn(server + '/' + topic + '-up', {
        method: 'POST', body: body,
        headers: { 'Content-Type': 'text/plain' } /* simple request: no preflight */
      }).then(function (r) {
        if (r && r.status === 429) {
          stats.up429++;
          upBlockedUntil = now() + 60000; /* quota: stop up-traffic, protect commands */
          log('[relay] up-topic 429 — pausing up-publish 60s (ntfy free quota)');
          return false;
        }
        stats.upSent++;
        return true;
      }).catch(function () {
        /* CORS-blocked response still means the POST was sent (simple
           request); count as sent-unconfirmed, never retry (dupes). */
        stats.upSent++;
        return true;
      });
    }
    /* Dec 14 diag beacon: proves to the control room that this page is
       alive, which transports are up, and WHY commands were rejected.
       kind:'diag' bypasses the daily state cap; cadence below keeps
       ntfy quota sane (2min x10 after load, then 10min). */
    var lastReject = null, lastRejectAckAt = 0, diagCount = 0;
    function noteReject(env, reason) {
      lastReject = { reason: reason, kind: env && env.kind || null,
        at: now(), envAt: env && Number(env.at) || null,
        skewMs: env && Number(env.at) ? now() - Number(env.at) : null };
      log('[relay] rejected ' + (env && env.kind) + ': ' + reason);
      /* ack the rejection (throttled) so control shows the real reason
         instead of a silent no-confirmation. Unsigned included: the ack
         grants nothing, it only reports. */
      if (ackEnabled && env && env.id && (env.kind === 'cmd' || env.kind === 'mute' || env.kind === 'ping')
          && now() - lastRejectAckAt > 4000) {
        lastRejectAckAt = now();
        publishUp({ kind: 'ack', ackId: env.id, result: 'rejected:' + reason,
          skewMs: lastReject.skewMs }, false);
      }
    }
    function publishDiag(reason) {
      var st = currentSource();
      return publishUp({ kind: 'diag', reason: reason || 'tick', scene: st.scene,
        transport: transport, mqttUp: mqttUp, topicIsDefault: topic === DEFAULT_TOPIC,
        rx: stats.rx, applied: stats.applied, rejected: stats.rejected,
        unsigned: stats.unsigned || 0, deduped: stats.deduped,
        lastReject: lastReject, diagV: 1 }, false);
    }
    setTimeout(function () { publishDiag('boot+20s'); }, 20000);
    setInterval(function () {
      diagCount++;
      if (diagCount > 10 && diagCount % 5 !== 0) return; /* -> 10min cadence */
      publishDiag('tick');
    }, 120000);
    /* Program rundown (Luke, Dec 14 6:21 AM): MQTT-only, every 4s —
       realtime for the control room without burning ntfy quota. */
    function publishProgram() {
      try {
        if (!mqtt) return;
        var f = g('__cbProgram'); if (!f) return;
        var body = JSON.stringify({ v: 1, kind: 'program', id: envId(), at: now(),
          program: f() });
        if (body.length > 3900) return;
        mqtt.publish('coastbeacon/' + topic + '-up', body);
        if (topic !== DEFAULT_TOPIC)
          mqtt.publish('coastbeacon/' + DEFAULT_TOPIC + '-up', body);
      } catch (e) {}
    }
    setInterval(publishProgram, 4000);
    setTimeout(publishProgram, 3000);
    function publishState(extra) {
      var st = currentSource();
      var env = { kind: 'state', scene: st.scene, src: st.src, playing: st.playing,
                  muted: st.muted, masterMute: masterMuted, board: board, transport: transport,
                  music: (typeof musicState === 'function' ? musicState() : null),
                  program: (function () { try { var pf = g('__cbProgram'); return pf ? pf() : null; } catch (e) { return null; } })(),
                  mqttUp: mqttUp, rx: stats.rx, rejected: stats.rejected,
                  lastReject: lastReject };
      if (extra) Object.keys(extra).forEach(function (k) { env[k] = extra[k]; });
      return publishUp(env, false);
    }

    /* ================= master mute ================= */
    function allMedia() {
      var list = [];
      try {
        var els = doc.querySelectorAll('video,audio');
        for (var i = 0; i < els.length; i++) list.push(els[i]);
      } catch (e) {}
      var cue = g('ctlCueAudio');
      if (cue && list.indexOf(cue) < 0) list.push(cue);
      if (relayCueAudio && list.indexOf(relayCueAudio) < 0) list.push(relayCueAudio);
      if (musicBedAudio && list.indexOf(musicBedAudio) < 0) list.push(musicBedAudio);
      return list;
    }
    function sweepMute() {
      applyBoard();
      if (!masterMuted) return;
      allMedia().forEach(function (el) { try { el.muted = true; } catch (e) {} });
    }
    function setMasterMute(muted, at) {
      muted = !!muted;
      if (at && at < masterMuteAt) return; /* stale */
      masterMuteAt = at || now();
      if (muted === masterMuted) { sweepMute(); return; }
      masterMuted = muted;
      if (muted) {
        sweepMute();
        try { var p = g('cbCameraPost'); if (p) p({ action: 'mute' }); } catch (e) {}
      } else {
        /* Unmute only what should be audible now: playing media in the
           on-air scene (or cue), excluding muted-by-design elements.
           Everything else stays muted until rotation plays it — the
           rotation unmutes audible scenes itself on play. */
        allMedia().forEach(function (el) {
          try {
            if (el.paused || el.ended) return;
            if (isDesignMuted(el)) return;
            var scene = el.closest ? el.closest('.scene') : null;
            if (scene && !scene.classList.contains('on')) return;
            el.muted = false;
          } catch (e) {}
        });
        try {
          var p2 = g('cbCameraPost');
          if (p2 && !g('cbCamMuted')) p2({ action: 'unmute' });
        } catch (e) {}
      }
      publishState({ reason: 'master-mute' });
    }
    /* rotation code unmutes on play (sponsor/Coast Check/Congress);
       catch every play + new elements while master-muted */
    try {
      doc.addEventListener('play', function () { sweepMute(); }, true);
      if (global.MutationObserver && doc.body) {
        new global.MutationObserver(function () { sweepMute(); })
          .observe(doc.body, { childList: true, subtree: true });
      }
    } catch (e) {}
    setInterval(sweepMute, 1000);

    /* ================= metering ================= */
    var actx = null, analysers = new WeakMap(), meterBuf = null;
    var intervalPeak = 0, lastRmsDb = null, lastPeakDb = null, meterMode = 'state-only';
    function ensureCtx() {
      if (actx) {
        if (actx.state === 'suspended' && actx.resume) actx.resume().catch(function () {});
        return actx;
      }
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      try { actx = new AC(); } catch (e) { return null; }
      if (actx.state === 'suspended' && actx.resume) actx.resume().catch(function () {});
      return actx;
    }
    try {
      ['pointerdown', 'keydown'].forEach(function (ev) {
        doc.addEventListener(ev, function () { ensureCtx(); }, { passive: true });
      });
    } catch (e) {}
    function eligible(el) {
      if (!el || el.paused || el.ended) return false;
      if (isDesignMuted(el)) return false;
      var src = el.currentSrc || el.src || '';
      if (!src) return false;
      if (/^(blob:|data:)/.test(src)) return true; /* MSE (hls.js) / inline */
      try {
        var u = new URL(src, global.location.href);
        return u.origin === global.location.origin;
      } catch (e) { return false; }
    }
    function analyserFor(el) {
      var ctx = ensureCtx();
      if (!ctx || ctx.state !== 'running') return null; /* never reroute into a suspended ctx */
      var node = analysers.get(el);
      if (node) return node;
      if (el.__cbRelayMetered) return null; /* source already created elsewhere */
      try {
        var srcNode = ctx.createMediaElementSource(el);
        var an = ctx.createAnalyser();
        an.fftSize = 2048;
        srcNode.connect(an);
        an.connect(ctx.destination); /* pass-through: program audio unchanged */
        el.__cbRelayMetered = true;
        analysers.set(el, an);
        return an;
      } catch (e) { return null; }
    }
    function currentSource() {
      var sceneEl = null, sceneId = null;
      try {
        sceneEl = doc.querySelector('.scene.on');
        sceneId = sceneEl ? sceneEl.id : null;
      } catch (e) {}
      var playing = null;
      allMedia().forEach(function (el) {
        if (playing) return;
        try {
          if (el.paused || el.ended) return;
          var sc = el.closest ? el.closest('.scene') : null;
          if (sc && !sc.classList.contains('on')) return;
          playing = el;
        } catch (e) {}
      });
      return {
        scene: sceneId,
        el: playing,
        src: playing ? (playing.id || (playing.currentSrc || '').split('/').pop() || 'media') : null,
        playing: !!playing,
        muted: playing ? !!playing.muted : null
      };
    }
    function sampleLevel() {
      var st = currentSource();
      lastRmsDb = null; lastPeakDb = null; meterMode = 'state-only';
      if (st.el && !masterMuted && !st.el.muted && eligible(st.el)) {
        var an = analyserFor(st.el);
        if (an) {
          if (!meterBuf || meterBuf.length !== an.fftSize) meterBuf = new Float32Array(an.fftSize);
          an.getFloatTimeDomainData(meterBuf);
          var sum = 0, peak = 0;
          for (var i = 0; i < meterBuf.length; i++) {
            var v = meterBuf[i]; sum += v * v;
            var a = Math.abs(v); if (a > peak) peak = a;
          }
          var rms = Math.sqrt(sum / meterBuf.length);
          lastRmsDb = rms > 0 ? Math.max(-60, 20 * Math.log10(rms)) : -60;
          intervalPeak = Math.max(intervalPeak, peak);
          lastPeakDb = intervalPeak > 0 ? Math.max(-60, 20 * Math.log10(intervalPeak)) : -60;
          meterMode = 'analyser';
        }
      }
      st.cueDb = null; st.musicDb = null;
      try {
        var cueEl = relayCueAudio || g('ctlCueAudio');
        if (cueEl && !cueEl.paused && !cueEl.muted && eligible(cueEl)) {
          var ca = analyserFor(cueEl);
          if (ca) { var cb = new Float32Array(ca.fftSize);
            ca.getFloatTimeDomainData(cb); var cs = 0;
            for (var ci = 0; ci < cb.length; ci++) cs += cb[ci] * cb[ci];
            var cr = Math.sqrt(cs / cb.length);
            st.cueDb = cr > 0 ? Math.max(-60, 20 * Math.log10(cr)) : -60; }
        }
        if (st.el && boardChan(st.el) === 'music') st.musicDb = lastRmsDb;
      } catch (e) {}
      return st;
    }
    setInterval(function () { /* local sampling 10/s, publish 2/s in lease */
      if (now() < leaseUntil) sampleLevel();
    }, 100);
    setInterval(function () {
      if (now() >= leaseUntil || !topic) return;
      var st = sampleLevel();
      publishUp({
        kind: 'level', db: lastRmsDb == null ? null : Math.round(lastRmsDb * 10) / 10,
        peakDb: lastPeakDb == null ? null : Math.round(lastPeakDb * 10) / 10,
        meter: meterMode, scene: st.scene, src: st.src,
        playing: st.playing, muted: st.muted, masterMute: masterMuted,
        cueDb: st.cueDb == null ? null : Math.round(st.cueDb * 10) / 10,
        musicDb: st.musicDb == null ? null : Math.round(st.musicDb * 10) / 10,
        board: board
      }, true);
      intervalPeak = 0;
    }, levelMs);

    /* ================= sponsor airings ================= */
    var lastSponsor = '';
    setInterval(function () {
      try {
        var sc = doc.getElementById('scene-sponsor');
        if (!sc || !sc.classList.contains('on')) { lastSponsor = ''; return; }
        var nameEl = sc.querySelector('.spname');
        var name = nameEl ? cleanText(nameEl.textContent, 80).trim() : '';
        if (name && name !== lastSponsor) {
          lastSponsor = name;
          publishUp({ kind: 'sponsor', name: name, scene: 'scene-sponsor' }, false);
        }
      } catch (e) {}
    }, 1000);

    /* ================= command validation + apply ================= */
    function fresh(at) {
      var t = Number(at);
      if (!isFinite(t) || t <= 0) return false;
      if (t < 1e12) t *= 1000; /* accept epoch seconds too */
      /* Dec 14: widened (was 3min/1min) — a skewed OBS-PC clock silently
         ate every TAKE with no ack. Replay still stopped by persisted
         env-id + cmd-id dedupe below. */
      return now() - t <= 10 * 60000 && t - now() <= 5 * 60000;
    }
    function validateCmd(cmd) {
      if (!cmd || typeof cmd !== 'object' ||
          !Object.prototype.hasOwnProperty.call(CMD_TYPES, cmd.type)) return null;
      var id = Number(cmd.id);
      /* r5: id is a Date.now() ms stamp — a huge/future id would poison
         ctlCmdSeen and dedupe every later legit TAKE forever */
      if (!Number.isInteger(id) || id <= 0 || id > now() + 5 * 60000) return null;
      if (!fresh(cmd.at)) return null;
      var out = { type: cmd.type, id: id, at: Number(cmd.at) > 1e12 ? Math.floor(cmd.at / 1000) : Number(cmd.at) };
      if (cmd.type === 'cut') {
        if (sceneAllowlist().indexOf(cmd.scene) < 0) return null;
        out.scene = cmd.scene;
        if (cmd.airport != null) {
          var apt = String(cmd.airport).toUpperCase();
          if (airportAllowlist().indexOf(apt) < 0) return null;
          out.airport = apt;
        }
        if (cmd.transition === 'fade' || cmd.transition === 'slide' || cmd.transition === 'cut')
          out.transition = cmd.transition;
      } else if (cmd.type === 'video') {
        var v = String(cmd.video || '');
        if (!VIDEO_RE.test(v) || v.indexOf('..') >= 0 || v.length > 200) return null;
        out.video = v; out.loop = !!cmd.loop;
        out.volume = clamp01(cmd.volume, 1); out.muted = !!cmd.muted;
        if (cmd.transition === 'fade' || cmd.transition === 'slide' || cmd.transition === 'cut')
          out.transition = cmd.transition;
      } else if (cmd.type === 'slate') {
        out.on = !!cmd.on;
        if (cmd.message != null) out.message = cleanText(cmd.message, 600);
        if (cmd.headline != null) out.headline = cleanText(cmd.headline, 90);
        if (cmd.sub != null) out.sub = cleanText(cmd.sub, 90);
        if (cmd.contact != null) out.contact = cleanText(cmd.contact, 120);
        if (['technical','info','warning','emergency'].indexOf(cmd.severity) >= 0)
          out.severity = cmd.severity;
        if (Array.isArray(cmd.lines))
          out.lines = cmd.lines.slice(0, 6).map(function (x) {
            return cleanText(x, 160).trim();
          }).filter(Boolean);
      } else if (cmd.type === 'queueVideo') {
        var qv = String(cmd.video || '');
        if (!VIDEO_RE.test(qv) || qv.indexOf('..') >= 0 || qv.length > 200) return null;
        out.video = qv; out.label = cleanText(cmd.label || '', 80);
        out.qid = cleanText(cmd.qid || String(id), 40);
        out.dur = Math.max(5, Math.min(600, Number(cmd.dur) || 60));
        if (cmd.index != null && isFinite(Number(cmd.index)))
          out.index = Math.max(0, Math.min(20, Math.floor(Number(cmd.index))));
      } else if (cmd.type === 'queueCamera') {
        out.label = cleanText(cmd.label || '', 80);
        out.qid = cleanText(cmd.qid || String(id), 40);
        out.dur = Math.max(5, Math.min(600, Number(cmd.dur) || 25));
        if (cmd.index != null && isFinite(Number(cmd.index)))
          out.index = Math.max(0, Math.min(20, Math.floor(Number(cmd.index))));
        if (cmd.kind === 'camscene') {
          if (['scene-traffic','scene-cams','scene-morningcams','scene-map'].indexOf(cmd.scene) < 0) return null;
          out.kind = 'camscene'; out.scene = cmd.scene;
        } else {
          var ch = String(cmd.host || ''), cs = String(cmd.stream || '');
          if (!/^streaminglym\d+\.mdottraffic\.com$/.test(ch)) return null;
          if (!/^[A-Za-z0-9._-]+\.stream$/.test(cs)) return null;
          out.kind = 'camera'; out.host = ch; out.stream = cs;
        }
      } else if (cmd.type === 'deleteVideo') {
        var dv = String(cmd.video || '');
        if (!VIDEO_RE.test(dv) || dv.indexOf('..') >= 0 || dv.length > 200) return null;
        out.video = dv; out.label = cleanText(cmd.label || '', 80);
        out.deleted = cmd.deleted !== false;
      } else if (cmd.type === 'queueRemove') {
        out.qid = cleanText(cmd.qid || '', 40);
        if (!out.qid) return null;
      } else if (cmd.type === 'queueMove') {
        out.qid = cleanText(cmd.qid || '', 40);
        if (!out.qid) return null;
        out.index = Math.max(0, Math.min(20, Math.floor(Number(cmd.index) || 0)));
      } else if (cmd.type === 'cueSet') {
        if (!Array.isArray(cmd.items) || !cmd.items.length) return null;
        out.items = [];
        cmd.items.slice(0, 24).forEach(function (d) {
          if (!d || typeof d !== 'object') return;
          var it = { qid: cleanText(d.qid || '', 40),
                     label: cleanText(d.label || '', 80),
                     dur: Math.max(5, Math.min(600, Number(d.dur) || 25)) };
          if (d.scene && /^scene-[a-z0-9-]+$/.test(String(d.scene))) {
            it.scene = String(d.scene);
            if (d.kind === 'camscene') it.kind = 'camscene';
          } else if (d.video && VIDEO_RE.test(String(d.video)) &&
                     String(d.video).indexOf('..') < 0 && String(d.video).length <= 200) {
            it.video = String(d.video);
          } else if (d.kind === 'camera' &&
                     /^streaminglym\d+\.mdottraffic\.com$/.test(String(d.host || '')) &&
                     /^[A-Za-z0-9._-]+\.stream$/.test(String(d.stream || ''))) {
            it.kind = 'camera'; it.host = String(d.host); it.stream = String(d.stream);
          } else if (!it.qid) return;
          out.items.push(it);
        });
        if (!out.items.length) return null;
      } else if (cmd.type === 'broadcast') {
        var bs = (cmd.broadcast && typeof cmd.broadcast === 'object') ? cmd.broadcast : {};
        var bo = { on: !!bs.on };
        if (bo.on) {
          var bc = Array.isArray(bs.center) ? bs.center : [];
          var blon = Number(bc[0]), blat = Number(bc[1]);
          if (!isFinite(blon) || !isFinite(blat) || blon < -180 || blon > 180 || blat < -85 || blat > 85) return null;
          bo.center = [blon, blat];
          bo.zoom = Math.max(2, Math.min(16, Number(bs.zoom) || 7.6));
          bo.bearing = Math.max(-360, Math.min(360, Number(bs.bearing) || 0));
          bo.pitch = Math.max(0, Math.min(70, Number(bs.pitch) || 0));
          bo.mode = ['single','national','satellite'].indexOf(bs.mode) >= 0 ? bs.mode : 'single';
          bo.site = /^[A-Z]{4}$/.test(String(bs.site || '')) ? String(bs.site) : 'KMOB';
          bo.layout = ['radar','compare','camera','graphics'].indexOf(bs.layout) >= 0 ? bs.layout : 'radar';
          bo.gfx = ['clear','detailed','top','pinned'].indexOf(bs.gfx) >= 0 ? bs.gfx : 'detailed';
          bo.radarTime = Math.max(0, Number(bs.radarTime) || 0);
          var bl = (bs.loop && typeof bs.loop === 'object') ? bs.loop : {};
          bo.loop = { playing: !!bl.playing,
                      frameTime: Math.max(0, Math.min(4102444800, Number(bl.frameTime) || 0)),
                      speed: Math.max(0.25, Math.min(4, Number(bl.speed) || 1)) };
          bo.tracks = bs.tracks !== false;
          bo.lightning = bs.lightning !== false;
          bo.lightningVerdict = cleanText(bs.lightningVerdict || '', 60);
          var bcmp = (bs.compare && typeof bs.compare === 'object') ? bs.compare : {};
          bo.compare = { on: !!bcmp.on,
                         layer: ['satellite','radar','alerts'].indexOf(bcmp.layer) >= 0 ? bcmp.layer : 'satellite',
                         split: Math.max(20, Math.min(80, Number(bcmp.split) || 50)) };
          var bpr = (bs.presenter && typeof bs.presenter === 'object') ? bs.presenter : {};
          bo.presenter = { on: !!bpr.on, name: cleanText(bpr.name || '', 60),
                           title: cleanText(bpr.title || '', 80),
                           mic: bpr.mic !== false, duck: bpr.duck !== false,
                           guest: !!bpr.guest };
          var be = (bs.elements && typeof bs.elements === 'object') ? bs.elements : {};
          bo.elements = { bug: be.bug !== false, viper: be.viper !== false,
                          sponsor: be.sponsor !== false, cta: be.cta !== false };
          if (bs.alert && typeof bs.alert === 'object') {
            var ba = { event: cleanText(bs.alert.event || '', 80),
                       area: cleanText(bs.alert.area || '', 200),
                       headline: cleanText(bs.alert.headline || '', 300),
                       expires: cleanText(bs.alert.expires || '', 40) };
            var bmo = bs.alert.motion;
            if (bmo && isFinite(Number(bmo.from)) && isFinite(Number(bmo.kt)) &&
                isFinite(Number(bmo.lat)) && isFinite(Number(bmo.lon)) &&
                Math.abs(Number(bmo.lat)) <= 85 && Math.abs(Number(bmo.lon)) <= 180)
              ba.motion = { from: Math.max(0, Math.min(360, Number(bmo.from))),
                            kt: Math.max(0, Math.min(200, Number(bmo.kt))),
                            lat: Number(bmo.lat), lon: Number(bmo.lon) };
            var bg = bs.alert.geometry;
            var ringOk = function (r) { return Array.isArray(r) && r.length >= 3 && r.length <= 90 &&
              r.every(function (pt) { return Array.isArray(pt) && isFinite(Number(pt[0])) && isFinite(Number(pt[1])) &&
                Math.abs(Number(pt[0])) <= 180 && Math.abs(Number(pt[1])) <= 85; }); };
            var ringClean = function (r) { return r.map(function (pt) {
              return [Math.round(Number(pt[0]) * 1000) / 1000, Math.round(Number(pt[1]) * 1000) / 1000]; }); };
            if (bg && bg.type === 'Polygon' && Array.isArray(bg.coordinates) &&
                bg.coordinates.length <= 3 && bg.coordinates.every(ringOk))
              ba.geometry = { type: 'Polygon', coordinates: bg.coordinates.map(ringClean) };
            else if (bg && bg.type === 'MultiPolygon' && Array.isArray(bg.coordinates) &&
                bg.coordinates.length <= 4 &&
                bg.coordinates.every(function (poly) { return Array.isArray(poly) && poly.length <= 3 && poly.every(ringOk); }))
              ba.geometry = { type: 'MultiPolygon', coordinates: bg.coordinates.map(function (poly) { return poly.map(ringClean); }) };
            bo.alert = ba;
          }
          if (bs.cam && typeof bs.cam === 'object' &&
              /^https:\/\/streaminglym\d+\.mdottraffic\.com\/thumbnail\?/.test(String(bs.cam.image || '')))
            bo.cam = { label: cleanText(bs.cam.label || '', 80),
                       city: cleanText(bs.cam.city || '', 40),
                       image: String(bs.cam.image).slice(0, 300) };
          bo.ink = [];
          (Array.isArray(bs.ink) ? bs.ink.slice(0, 40) : []).forEach(function (sk) {
            if (!sk || ['pen','circle','arrow'].indexOf(sk.tool) < 0 || !Array.isArray(sk.pts)) return;
            var pts = sk.pts.slice(0, 120).filter(function (pt) {
              return Array.isArray(pt) && isFinite(Number(pt[0])) && isFinite(Number(pt[1]));
            }).map(function (pt) { return [Math.max(0, Math.min(1, Number(pt[0]))),
                                           Math.max(0, Math.min(1, Number(pt[1])))]; });
            if (pts.length < 2) return;
            bo.ink.push({ tool: sk.tool,
              color: /^#[0-9a-f]{6}$/i.test(String(sk.color || '')) ? String(sk.color) : '#facc15',
              width: Math.max(1, Math.min(15, Number(sk.width) || 5)), pts: pts });
          });
          if (Array.isArray(bs.laser) && isFinite(Number(bs.laser[0])) && isFinite(Number(bs.laser[1])))
            bo.laser = [Math.max(0, Math.min(1, Number(bs.laser[0]))),
                        Math.max(0, Math.min(1, Number(bs.laser[1])))];
        }
        out.broadcast = bo;
      } else if (cmd.type === 'camera') {
        if (!Object.prototype.hasOwnProperty.call(CAM_ACTIONS, cmd.action)) return null;
        out.action = cmd.action;
        if (cmd.name != null) out.name = cleanText(cmd.name, 80);
      }
      return out;
    }
    function applyCmd(cmd) {
      var seen = Number(g('ctlCmdSeen')) || 0;
      if (seen > now() + 5 * 60000) { /* poisoned dedupe self-heal */
        seen = 0; setG('ctlCmdSeen', 0);
        try { global.localStorage.setItem('cc24_ctl_cmd', '0'); } catch (e) {}
      }
      if (cmd.id <= seen) { stats.deduped++; return 'deduped'; }
      /* mark seen BEFORE applying, exactly like ctlPoll, so the later
         control.json poll of the same command is a no-op */
      setG('ctlCmdSeen', cmd.id);
      try { global.localStorage.setItem('cc24_ctl_cmd', String(cmd.id)); } catch (e) {}
      if (hooks.onCommand) { hooks.onCommand(cmd); stats.applied++; return 'applied'; }
      if (cmd.type === 'hold') setG('ctlHold', true);
      else if (cmd.type === 'release' || cmd.type === 'resume') {
        setG('ctlHold', false);
        var v = doc.getElementById('ctlvid'); if (v) v.pause();
        setG('holdUntil', 0);
      } else if (cmd.type === 'slate') {
        var sf = g('slateCommand'); if (sf) sf(cmd);
      } else if (cmd.type === 'camera') {
        var f = g('cbCameraCommand'); if (f) f(cmd);
      } else if (cmd.type === 'skip') {
        var sk = g('__cbSkip'); if (sk) sk();
      } else if (cmd.type === 'queueVideo' || cmd.type === 'queueCamera') {
        var qa = g('__cbQueueAdd'); if (qa) qa(cmd);
      } else if (cmd.type === 'queueRemove') {
        var qr = g('__cbQueueRemove'); if (qr) qr(cmd.qid);
      } else if (cmd.type === 'queueClear') {
        var qc = g('__cbQueueClear'); if (qc) qc();
      } else if (cmd.type === 'queueMove') {
        var qm = g('__cbQueueMove'); if (qm) qm(cmd.qid, cmd.index);
      } else if (cmd.type === 'cueSet') {
        var cs = g('__cbCueSet'); if (cs) cs(cmd.items);
      } else if (cmd.type === 'deleteVideo') {
        var dvf = g('__cbDeleteVideo'); if (dvf) dvf(cmd);
      } else if (cmd.type === 'broadcast') {
        var bf = g('__cbBroadcast'); if (bf) bf(cmd);
      } else if (cmd.type === 'cut' || cmd.type === 'video') {
        setG('ctlPending', cmd);
        var t = g('ctlTry'); if (t) t(); /* locks queue inside ctlTry */
      }
      stats.applied++;
      return 'applied';
    }
    function applyCue(cue) {
      if (!cue || typeof cue !== 'object' || !fresh(cue.at)) return false;
      var at = Number(cue.at) < 1e12 ? Number(cue.at) * 1000 : Number(cue.at);
      var seenAt = Number(g('ctlCueAt')) || 0;
      if (at <= seenAt) { stats.deduped++; return false; }
      if (!cue.stop && !CUE_RE.test(String(cue.file || ''))) return false;
      setG('ctlCueAt', at);
      var cur = g('ctlCueAudio');
      if (cur) try { cur.pause(); } catch (e) {}
      if (relayCueAudio) try { relayCueAudio.pause(); } catch (e) {}
      if (cue.stop) { relayCueAudio = null; setG('ctlCueAudio', null); return true; }
      var a = new global.Audio(cue.file);
      a.volume = boardGain('cues');
      a.muted = boardGain('cues') === 0;
      relayCueAudio = a;
      setG('ctlCueAudio', a); /* polled stop-cue can stop a relay cue */
      var p = a.play(); if (p && p.catch) p.catch(function () {});
      return true;
    }
    function applyLT(lt) {
      if (!lt || typeof lt !== 'object') return false;
      var box = doc.getElementById('ctl-lt');
      if (!box) return false;
      var style = Object.prototype.hasOwnProperty.call(LT_STYLES, lt.style) ? lt.style : 'beacon';
      var name = cleanText(lt.name, 80), title = cleanText(lt.title, 80);
      var show = !!(lt.visible && (name || title));
      box.className = show ? ('on ' + style) : style;
      var b = box.querySelector('b'), s = box.querySelector('span');
      if (b) b.textContent = name;
      if (s) s.textContent = title;
      var hideSec = Math.max(0, Math.min(60, Number(lt.hideSec) || 0));
      if (show && hideSec > 0) {
        var shownAt = Number(lt.shownAt) || now();
        var remain = shownAt + hideSec * 1000 - now();
        if (remain <= 0) box.classList.remove('on');
        else setTimeout(function () { box.classList.remove('on'); }, remain);
      }
      return true;
    }
    function applyStatePatch(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return false;
      var clean = sanitize(patch, 0);
      Object.keys(clean).forEach(function (k) {
        if (!PATCH_KEYS[k]) delete clean[k]; /* allowlist, Dec 13 */
      });
      if (!Object.keys(clean).length) return false;
      /* relayTopic/relayServer are NOT accepted over relay (topic
         hijack); they only arrive via control.json poll below. */
      if (clean.masterMute && typeof clean.masterMute === 'object')
        setMasterMute(!!clean.masterMute.muted, Number(clean.masterMute.at) || now());
      if (clean.audioBoard) setBoard(clean.audioBoard);
      if (clean.musicBed) setMusicBed(clean.musicBed);
      if (hooks.onStatePatch) { hooks.onStatePatch(clean); return true; }
      var cur = global.__controlState || {};
      var merged = Object.assign({}, cur, clean);
      global.__controlState = merged;
      var upd = Number(clean.updated) || 0;
      if (upd > (Number(g('ctlStateAt')) || 0)) setG('ctlStateAt', upd);
      var f = g('ctlApplyState');
      if (f) f(merged);
      return true;
    }

    /* chunk reassembly (round 4): control splits >3900B envelopes
       into kind:'chunk' {cid,i,n,data} slices of the JSON. Caps:
       n<=32, total<=96KB, assemblies expire after 30s, max 4 open.
       The reassembled envelope goes through handleEnvelope normally
       (freshness/dedupe/validation all still apply). */
    var chunkBuf = {};
    function handleChunk(env) {
      var cid = String(env.cid || '');
      var i = Number(env.i), n = Number(env.n);
      if (!/^[A-Za-z0-9-]{8,48}$/.test(cid) || !isFinite(i) || !isFinite(n) ||
          n < 1 || n > 32 || i < 0 || i >= n ||
          typeof env.data !== 'string' || env.data.length > 3400) {
        stats.rejected++; return;
      }
      var t = now();
      Object.keys(chunkBuf).forEach(function (k) {
        if (t - chunkBuf[k].at > 30000) delete chunkBuf[k];
      });
      if (!chunkBuf[cid] && Object.keys(chunkBuf).length >= 4) {
        stats.rejected++; return;
      }
      var buf = chunkBuf[cid] || (chunkBuf[cid] = { at: t, n: n, parts: {}, got: 0, bytes: 0 });
      if (buf.n !== n) { delete chunkBuf[cid]; stats.rejected++; return; }
      if (buf.parts[i] == null) {
        buf.parts[i] = env.data; buf.got++; buf.bytes += env.data.length;
        if (buf.bytes > 98304) { delete chunkBuf[cid]; stats.rejected++; return; }
      }
      if (buf.got < buf.n) return;
      var full = '';
      for (var j = 0; j < buf.n; j++) full += buf.parts[j];
      delete chunkBuf[cid];
      var inner;
      try { inner = JSON.parse(full); } catch (e) { stats.rejected++; return; }
      if (!inner || inner.kind === 'chunk') { stats.rejected++; return; }
      stats.chunked = (stats.chunked || 0) + 1;
      handleEnvelope(inner);
    }

    /* rate limits (Dec 13): sliding 60s windows. Normal control use
       is a few/min; a flood (forged or fat-finger script) gets cut. */
    var rateLog = [], rateLogHard = [];
    function rateOk(env) {
      var t = now();
      rateLog = rateLog.filter(function (x) { return t - x < 60000; });
      rateLogHard = rateLogHard.filter(function (x) { return t - x < 60000; });
      var hard = env.kind === 'mute' ||
        (env.kind === 'cmd' && env.cmd &&
         (env.cmd.type === 'slate' || env.cmd.type === 'hold'));
      var soft = env.kind === 'lease' || env.kind === 'ping';
      if (rateLog.length >= 60) return false;
      if (hard && rateLogHard.length >= 10) return false;
      if (soft && rateLog.filter(function (x) { return t - x < 10000; }).length >= 6)
        return false;
      rateLog.push(t);
      if (hard) rateLogHard.push(t);
      return true;
    }
    function handleEnvelope(env) {
      stats.rx++;
      if (!env || env.v !== 1 || typeof env.kind !== 'string') { stats.rejected++; noteReject(env, 'bad-shape'); return; }
      if (!env.id || typeof env.id !== 'string' || env.id.length > 48) { stats.rejected++; noteReject(env, 'bad-id'); return; }
      if (!fresh(env.at)) { stats.rejected++; noteReject(env, 'stale-or-future-clock'); return; }
      if (!verifyEnv(env)) { /* unsigned/forged: topic alone is not enough */
        stats.rejected++; stats.unsigned = (stats.unsigned || 0) + 1;
        noteReject(env, 'bad-signature');
        return;
      }
      if (!rememberEnv(env.id)) { stats.deduped++; return; }
      if (!rateOk(env)) {
        stats.rejected++; stats.rateLimited = (stats.rateLimited || 0) + 1;
        log('[relay] rate-limited ' + env.kind);
        if (ackEnabled && (env.kind === 'cmd' || env.kind === 'mute'))
          publishUp({ kind: 'ack', ackId: env.id, result: 'rate-limited' }, false);
        return;
      }
      if (env.kind === 'chunk') { handleChunk(env); return; }
      var result = null;
      if (env.kind === 'cmd') {
        var cmd = validateCmd(env.cmd);
        if (!cmd) { stats.rejected++; noteReject(env, 'cmd-invalid(scene/clock/id)'); return; }
        result = applyCmd(cmd);
        if (ackEnabled) publishUp({ kind: 'ack', ackId: env.id, cmdId: cmd.id,
          cmdType: cmd.type, result: result }, false);
      } else if (env.kind === 'mute') {
        if (typeof env.muted !== 'boolean') { stats.rejected++; noteReject(env, 'mute-invalid'); return; }
        setMasterMute(env.muted, Number(env.at));
        stats.applied++;
        if (ackEnabled) publishUp({ kind: 'ack', ackId: env.id, cmdType: 'mute',
          result: masterMuted ? 'muted' : 'unmuted' }, false);
      } else if (env.kind === 'cue') {
        if (applyCue(env.cue)) stats.applied++; else stats.rejected++;
      } else if (env.kind === 'lt') {
        if (applyLT(env.lowerThird)) stats.applied++; else stats.rejected++;
      } else if (env.kind === 'statePatch') {
        if (applyStatePatch(env.patch)) stats.applied++; else stats.rejected++;
      } else if (env.kind === 'lease') {
        var until = Number(env.until);
        if (isFinite(until) && until > now() && until <= now() + 300000) {
          if (leaseUntil <= now()) leaseLevelSent = 0; /* new lease, fresh budget */
          leaseUntil = until;
          publishState({ reason: 'lease' });
        }
      } else if (env.kind === 'ping') {
        publishState({ reason: 'ping', ackId: env.id });
      } else {
        stats.rejected++;
      }
    }
    function handleNtfyMessage(data) {
      /* ntfy SSE/WS frame: {id,time,event:'message',topic,message:'<envelope json>'} */
      var frame;
      try { frame = JSON.parse(data); } catch (e) { return; }
      lastEventAt = now();
      if (!frame || frame.event !== 'message' || typeof frame.message !== 'string') return;
      if (frame.message.length > 3900) { stats.rejected++; return; }
      var env;
      try { env = JSON.parse(frame.message); } catch (e) { stats.rejected++; return; }
      handleEnvelope(env);
    }

    /* ================= subscribe w/ backoff ================= */
    function scheduleReconnect() {
      if (stopped || !topic) return;
      clearTimeout(reconnectTimer);
      var wait = backoffMs + Math.floor(Math.random() * 500);
      backoffMs = Math.min(60000, backoffMs * 2);
      stats.reconnects++;
      reconnectTimer = setTimeout(connect, wait);
    }
    function connect() {
      if (stopped || !topic) return;
      disconnect(false);
      lastEventAt = now();
      var useWs = sseFailures >= 2 && WS;
      if (!useWs && ES) {
        transport = 'sse';
        try { es = new ES(server + '/' + topic + (topic !== DEFAULT_TOPIC ? ',' + DEFAULT_TOPIC : '') + '/sse'); }
        catch (e) { sseFailures++; scheduleReconnect(); return; }
        var opened = false;
        es.onopen = function () { opened = true; backoffMs = 1000; lastEventAt = now();
          log('[relay] SSE connected'); publishState({ reason: 'hello' }); publishDiag('sse-up'); };
        es.onmessage = function (e) { handleNtfyMessage(e.data); };
        es.onerror = function () {
          if (!opened) sseFailures++;
          try { es.close(); } catch (e) {}
          es = null; transport = null;
          scheduleReconnect();
        };
      } else if (WS) {
        transport = 'ws';
        var wsUrl = server.replace(/^http/, 'ws') + '/' + topic + (topic !== DEFAULT_TOPIC ? ',' + DEFAULT_TOPIC : '') + '/ws';
        try { ws = new WS(wsUrl); }
        catch (e) { scheduleReconnect(); return; }
        ws.onopen = function () { backoffMs = 1000; lastEventAt = now();
          log('[relay] WS connected'); publishState({ reason: 'hello' }); publishDiag('ws-up'); };
        ws.onmessage = function (e) { handleNtfyMessage(e.data); };
        ws.onerror = function () { try { ws.close(); } catch (e) {} };
        ws.onclose = function () { ws = null; transport = null; scheduleReconnect(); };
      }
    }
    function disconnect(cancelTimer) {
      if (cancelTimer) clearTimeout(reconnectTimer);
      if (es) { try { es.onmessage = es.onerror = es.onopen = null; es.close(); } catch (e) {} es = null; }
      if (ws) { try { ws.onmessage = ws.onerror = ws.onclose = ws.onopen = null; ws.close(); } catch (e) {} ws = null; }
      transport = null;
    }
    /* keepalive watchdog: ntfy sends keepalive ~45s; recycle a
       silently-dead connection after 100s of nothing */
    watchdogTimer = setInterval(function () {
      if (!topic || stopped) return;
      if ((es || ws) && now() - lastEventAt > 100000) {
        log('[relay] watchdog recycle');
        sseFailures = 0;
        disconnect(true); connect();
      }
    }, 15000);

    /* ================= topic learning ================= */
    function setTopic(t) {
      if (!TOPIC_RE.test(t || '') || t === topic) return;
      topic = t; sseFailures = 0; backoffMs = 1000;
      try { global.localStorage.setItem('cc24_relay_topic', topic); } catch (e) {}
      log('[relay] topic learned, connecting');
      connect(); mqttStart();
    }
    if (opts.topic) setTopic(opts.topic);
    else {
      var cached = null;
      try { cached = global.localStorage.getItem('cc24_relay_topic'); } catch (e) {}
      if (cached === OLD_DEFAULT_TOPIC) cached = null; /* Dec 13 rotation */
      setTopic(cached && TOPIC_RE.test(cached) ? cached : DEFAULT_TOPIC);
    }
    /* poll the state ctlPoll already fetched (no extra network):
       learn/rotate topic, apply masterMute fallback, relay server */
    var lastStateUpdated = 0;
    setInterval(function () {
      var st = global.__controlState;
      if (!st) return;
      if (st.relayTopic) setTopic(st.relayTopic);
      if (st.relayServer && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(st.relayServer)
          && st.relayServer.replace(/\/+$/, '') !== server) {
        server = st.relayServer.replace(/\/+$/, '');
        sseFailures = 0; if (topic) connect();
      }
      var upd = Number(st.updated) || 0;
      if (upd && upd !== lastStateUpdated) {
        lastStateUpdated = upd;
        if (st.masterMute && typeof st.masterMute === 'object')
          setMasterMute(!!st.masterMute.muted, Number(st.masterMute.at) || upd);
      }
    }, 2000);

    /* bridge for channel-proof.js / channel-ads.js: publish a
       proof entry on the up-topic (daily-capped like sponsor) */
    global.__relayPublish = function (kind, entry) {
      if (kind && typeof kind === 'object') { entry = kind.entry; kind = kind.topic; }
      if (kind !== 'proof' || !entry || typeof entry !== 'object') return false;
      return publishUp({ kind: 'proof', entry: sanitize(entry, 0) }, false);
    };
    return {
      active: true,
      stop: function () { stopped = true; disconnect(true); clearInterval(watchdogTimer); },
      setTopic: setTopic,
      setMasterMute: setMasterMute,
      setBoard: setBoard, getBoard: function () { return board; },
      isMasterMuted: function () { return masterMuted; },
      handleEnvelope: handleEnvelope, /* test hook */
      stats: function () {
        return Object.assign({}, stats, { topic: topic ? 'set' : null,
          transport: transport, mqttUp: mqttUp, masterMuted: masterMuted,
          leaseUntil: leaseUntil, leaseLevelSent: leaseLevelSent });
      }
    };
  }

  global.CoastBeaconRelayChannel = { start: start };
  if (typeof module !== 'undefined' && module.exports) module.exports = { start: start };
})(typeof window !== 'undefined' ? window : globalThis);
