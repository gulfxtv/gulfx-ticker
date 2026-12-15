/* ============================================================
   Coast Beacon — INSTANT RELAY (control-room side) + program
   meter + master MUTE. Luke, Dec 12 2026.

   How it hooks in WITHOUT editing control.html logic:
   it wraps window.writeControl — the single funnel every
   existing send goes through (TAKE/CUT/hold/resume/video via
   sendCmd, GFX/audio/settings via sendState, lower third,
   cues, camera, rundown/overlays savePatch). The wrapper
   dry-runs the mutation on a draft to see what is being sent,
   publishes the same command/state to ntfy instantly, then
   calls the original writeControl so control.json fallback
   still lands 30-90s later. Channel dedupes by command id:
   first path wins, no double-apply. If relay is down/topic
   unset, behaviour is exactly today's control room.

   Topic: generated here (Settings panel injected below),
   stored in localStorage cb_relay_topic, and written into
   control.json state.relayTopic so the channel learns it.
   PUBLIC-REPO TRADEOFF, plainly: control.json is in the public
   gulfxtv/gulfx-ticker repo, so the topic is readable by
   anyone who looks. On public ntfy the topic is the password:
   a stranger who reads it can cut scenes/mute/fire cues until
   the topic is rotated (Settings -> Rotate; channel relearns
   on its next poll). They cannot get the GitHub token (never
   leaves this browser), run code, or change files. Channel
   validates every command shape strictly and severe/Congress
   locks still outrank relay. If that tradeoff ever stops
   being acceptable: self-host ntfy with auth, or drop relay
   and keep the 30-90s poll. See README.md.

   Quota honesty: free ntfy.sh = 250 messages/day/IP, burst 60
   refill 1/5s. Manual control (TAKEs, cues, GFX) is nowhere
   near that. The 2/s program meter is the hungry part, so it
   runs only while the meter panel is open (lease), channel-
   side budget-capped. Meter UI labels stale/throttled data
   instead of pretending. Local cue metering is real WebAudio
   in this page, no relay involved.

   Lite mode: adds ZERO iframes. One SSE/WS connection for the
   up-topic (only when a topic exists), canvas meter draws on
   a 100ms timer paused when the tab is hidden.

   Integration: load AFTER control.html's main script, then
   CoastBeaconRelayControl.start(). See README.md for DOM ids.
   ============================================================ */
(function (global) {
  'use strict';

  var TOPIC_RE = /^[A-Za-z0-9_-]{16,64}$/;
  /* Built-in default topic (Dec 12 2026): live control works with
     ZERO setup / no GitHub token. Same topic embedded in
     relay-channel.js. Obscurity only (public pages) — rotate in
     Settings if abused; a stored/rotated topic wins over this. */
  var OLD_DEFAULT_TOPIC = 'cb-fb7f18ea1aa3c2d61abd253929ece725';
  var DEFAULT_TOPIC = 'cb-e37d4688a03b6ddeb8d6459a2c22a132'; /* rotated Dec 13 2026 */
  global.CB_DEFAULT_RELAY_TOPIC = DEFAULT_TOPIC;
  global.CB_OLD_RELAY_TOPIC = OLD_DEFAULT_TOPIC;
var CB_SIGN_KEY = ['7445cee2069c4236','08eda1a35a153a05','fd413e0e463eeecb'].join('');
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
function signEnv(env) {
    delete env.sig;
    env.sig = cbHmacHex(CB_SIGN_KEY, cbCanon(env));
  }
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
  function randHex(bytes) {
    var a = new Uint8Array(bytes);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(a);
    else for (var i = 0; i < bytes; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(a, function (b) {
      return ('0' + b.toString(16)).slice(-2);
    }).join('');
  }
  function envId() { return now() + '-' + randHex(4); }
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function start(opts) {
    opts = opts || {};
    var fetchFn = opts.fetch || global.fetch;
    var ES = opts.EventSource || global.EventSource;
    var WS = opts.WebSocket || global.WebSocket;
    var log = opts.log || function () {};
    var server = String(opts.server || localStorage.getItem('cb_relay_server') || 'https://ntfy.sh')
      .replace(/\/+$/, '');
    var topic = opts.topic || localStorage.getItem('cb_relay_topic') || DEFAULT_TOPIC;
    if (topic === OLD_DEFAULT_TOPIC) { /* Dec 13 rotation migration */
      topic = DEFAULT_TOPIC;
      try { localStorage.setItem('cb_relay_topic', topic); } catch (e) {}
    }
    if (!TOPIC_RE.test(topic)) topic = '';

    var masterMuted = false;
    var relayUp = false, transport = null, es = null, ws = null;
    var backoffMs = 1000, reconnectTimer = null, lastEventAt = 0, sseFailures = 0;
    var lastLevel = null, lastLevelAt = 0, lastState = null, sponsorLog = [];
    var pendingAcks = {}; /* envId -> {label, at} */
    var chanLink = null; /* Dec 14: last channel diag/state beacon */
    var controlBootAt = now();
    function chanLinkText() {
      if (!chanLink) return now() - controlBootAt > 30000
        ? 'Channel: NO BEACON — OBS page not running/receiving relay (check OBS source URL + refresh cache)'
        : 'Channel: waiting for beacon…';
      var age = Math.round((now() - chanLink.at) / 1000);
      var t = 'Channel: seen ' + age + 's ago · ntfy ' + (chanLink.transport || 'down') +
        ' · MQTT ' + (chanLink.mqttUp ? 'up' : 'down') +
        (chanLink.scene ? ' · ' + chanLink.scene : '');
      if (chanLink.lastReject && now() - chanLink.lastReject.at < 600000)
        t += ' · last reject: ' + chanLink.lastReject.reason +
          (chanLink.lastReject.skewMs != null
            ? ' (clock skew ' + Math.round(chanLink.lastReject.skewMs / 1000) + 's)' : '');
      return t;
    }
    var leaseTimer = null, meterWanted = false;
    var stats = { sent: 0, sendFail: 0, acks: 0, levels: 0, sponsors: 0, chunked: 0 };
    var mqttUp = false;
    var mqtt = topic ? cbMqttClient(
      ['coastbeacon/' + topic + '-up', 'coastbeacon/' + DEFAULT_TOPIC + '-up'],
      function (payload) { try { handleUp(JSON.parse(payload)); } catch (e) {} },
      function (up) { mqttUp = up; updateRelayDot(); }) : null;

    function status(m) {
      if (typeof global.status === 'function') global.status(m);
      log('[relay] ' + m);
    }

    /* ================= publish (down-topic) ================= */
    var RELAY_MAX = 3900; /* ntfy 4096B cap, headroom for framing */
    function publish(env) {
      if (!topic) return Promise.resolve(false);
      env.v = 1; env.id = env.id || envId(); env.at = env.at || now();
      env.nonce = env.nonce || randHex(8);
      signEnv(env); /* channel rejects unsigned/badly-signed (Dec 13) */
      var split = env.__split; delete env.__split; /* never on the wire */
      var body = JSON.stringify(env);
      if (split) env.__split = split;
      /* ntfy cap is BYTES: emoji/unicode text under-counts as chars */
      var byteLen = (typeof TextEncoder !== 'undefined')
        ? new TextEncoder().encode(body).length : body.length;
      if (byteLen > RELAY_MAX) return publishLarge(env, body);
      return publishRaw(body);
    }
    function publishRaw(body) {
      if (mqtt) { mqtt.publish('coastbeacon/' + topic, body);
        if (topic !== DEFAULT_TOPIC) mqtt.publish('coastbeacon/' + DEFAULT_TOPIC, body); }
      /* Dec 14 self-heal: if this browser stored a rotated topic the
         channel never learned (GitHub save failing), also publish to
         the built-in topic the channel always listens to. */
      if (topic !== DEFAULT_TOPIC) {
        fetchFn(server + '/' + DEFAULT_TOPIC, { method: 'POST', body: body,
          headers: { 'Content-Type': 'text/plain' } }).catch(function () {});
      }
      return fetchFn(server + '/' + topic, {
        method: 'POST', body: body,
        headers: { 'Content-Type': 'text/plain' }
      }).then(function (r) {
        if (r && r.status === 429) {
          if (mqttUp) { stats.sent++; global.__relayLastSent = now();
            status('Sent via MQTT relay (ntfy rate-limited — backup carried it).'); return true; }
          stats.sendFail++;
          status('Relay rate-limited (ntfy free quota) — command still going via control.json (30-90s).');
          return false;
        }
        if (r && !r.ok) { /* 400/403/413 etc. is NOT sent */
          stats.sendFail++;
          status('Relay rejected the message (HTTP ' + r.status + ') — it did not go out instantly. Check the relay topic/server in Settings.');
          return false;
        }
        stats.sent++; global.__relayLastSent = now();
        return true;
      }).catch(function () {
        /* Dec 15: MQTT is a full second transport — if it's up, the
           command DID go out even when ntfy fetch dies. Saying FAILED
           made Luke think control/cameras were down while the cue
           landed. Only claim failure when BOTH transports are down. */
        if (mqttUp) { stats.sent++; global.__relayLastSent = now();
          status('Sent via MQTT relay (ntfy unreachable — backup carried it).');
          return true; }
        stats.sendFail++;
        status('Relay send FAILED (network) — command did NOT go out. Check connection, then TAKE again.');
        return false;
      });
    }
    /* Large patches (round 4): instead of dropping >3900B, split.
       1) statePatch: one envelope per top-level key (channel merges
          keys independently, order-safe). 2) Any single key/envelope
          still too large: kind:'chunk' slices of the JSON, reassembled
          by relay-channel.js (cid/i/n, capped + expiring there).
       Sequential sends so ntfy ordering/burst stays sane. */
    function publishLarge(env, body) {
      if (env.kind === 'statePatch' && env.patch &&
          typeof env.patch === 'object' && !env.__split) {
        var keys = Object.keys(env.patch);
        if (keys.length > 1) {
          var chain = Promise.resolve(true);
          keys.forEach(function (k) {
            chain = chain.then(function () {
              var sub = { kind: 'statePatch', patch: {}, __split: 1 };
              sub.patch[k] = env.patch[k];
              if (k !== 'updated' && env.patch.updated != null)
                sub.patch.updated = env.patch.updated;
              return publish(sub);
            });
          });
          return chain;
        }
      }
      var clean = Object.assign({}, env); delete clean.__split;
      signEnv(clean); /* inner envelope must verify on reassembly */
      var full = JSON.stringify(clean);
      var cid = envId(), slice = 3000; stats.chunked++;
      var n = Math.ceil(full.length / slice);
      if (n > 32) { /* >96KB: refuse honestly, control.json path remains */
        stats.sendFail++;
        status('Relay message too large even chunked (' + full.length +
          ' bytes) — it will land via control.json instead (needs token).');
        return Promise.resolve(false);
      }
      var chain2 = Promise.resolve(true);
      for (var i = 0; i < n; i++) {
        (function (i) {
          chain2 = chain2.then(function () {
            return publish({ kind: 'chunk', cid: cid, i: i, n: n,
              data: full.slice(i * slice, (i + 1) * slice) });
          });
        })(i);
      }
      return chain2;
    }
    function publishWithAck(env, label) {
      env.id = envId();
      pendingAcks[env.id] = { label: label, at: now() };
      setTimeout(function () {
        if (!pendingAcks[env.id]) return;
        delete pendingAcks[env.id];
        /* Dec 14: silent no-ack = TAKE looked dead. Say so loudly
           with the fix (OBS cache is the usual culprit). */
        status('No confirmation from channel for ' + label +
          ' — sent on BOTH relays (ntfy + MQTT backup). ' + chanLinkText() +
          '. OBS: right-click Browser source > Refresh cache of current page, then TAKE again.');
        var L = $('landing');
        if (L) {
          L.style.display = 'block';
          L.textContent = 'Not confirmed on air: ' + label +
            '. Refresh OBS cache, then TAKE again.';
        }
      }, 6000);
      return publish(env);
    }

    /* ================= wrap writeControl =================
       Dry-run mut() on a draft seeded from lastKnownState to see
       the command/state being written, relay it instantly, then
       run the original (GitHub) write unchanged. Mutations in
       control.html are pure assignments, safe to dry-run. */
    function relayFromDraft(draft, known) {
      if (!topic || !draft) return;
      if (draft.command && draft.command.type) {
        publishWithAck({ kind: 'cmd', cmd: draft.command },
          draft.command.type + (draft.command.scene ? ' ' + draft.command.scene : ''));
        /* slate/reset write state+command in one commit: also relay
           EVERY changed state key (audit Dec 12: resetAll's overlays/
           LT/audio/clock reset never reached the channel without a
           token — only slate was relayed). Topic rotation still
           never rides the old topic. */
        var sc = {};
        Object.keys(draft.state || {}).forEach(function (k) {
          if (k === 'relayTopic') return;
          if (JSON.stringify((known || {})[k]) !== JSON.stringify(draft.state[k])) sc[k] = draft.state[k];
        });
        if (Object.keys(sc).some(function (k) { return k !== 'updated'; }))
          publish({ kind: 'statePatch', patch: sc });
        return;
      }
      var full = draft.state;
      if (!full || typeof full !== 'object') return;
      /* INTEGRATOR FIX: relay only keys the mutation changed vs
         lastKnownState — publishing the whole seeded draft would
         re-apply stale overlays/LT/slate over newer channel state */
      var st = {};
      Object.keys(full).forEach(function (k) {
        if (JSON.stringify((known || {})[k]) !== JSON.stringify(full[k])) st[k] = full[k];
      });
      if (!Object.keys(st).length) return;
      /* an updated-only diff is a no-op (audit Dec 12: Hide LT after
         Show LT relayed {updated} alone and the LT stayed on air);
         the baseline advance in the wrapper below is what makes the
         NEXT diff honest, so suppress the empty patch itself */
      if (Object.keys(st).every(function (k) { return k === 'updated'; })) return;
      /* NEVER relay a topic rotation over the old topic: anyone
         listening on the old (possibly compromised) topic would
         learn the new one. Topic/server changes go GitHub-only;
         channel relearns via poll. */
      if (st.relayTopic) return;
      /* cue / lower-third / master-mute get their own kinds so the
         channel can apply them without a full state repaint */
      /* persistence-only keys the channel never reads: relaying them
         burns ntfy quota (graphics library alone = ~16 chunks) */
      ['graphicsLibrary', 'shoutQueue', 'streamLinks'].forEach(function (k) {
        delete st[k];
      });
      if (!Object.keys(st).length ||
          Object.keys(st).every(function (k) { return k === 'updated'; }))
        return;
      var keys = Object.keys(st);
      if (st.cue && keys.length <= 3) { publish({ kind: 'cue', cue: st.cue }); return; }
      if (st.lowerThird && keys.length <= 3) {
        publish({ kind: 'lt', lowerThird: st.lowerThird }); return;
      }
      if (st.masterMute && keys.length <= 3) {
        publishWithAck({ kind: 'mute', muted: !!st.masterMute.muted },
          st.masterMute.muted ? 'MUTE' : 'UNMUTE');
        return;
      }
      publish({ kind: 'statePatch', patch: st });
    }
    var origWriteControl = global.writeControl;
    if (typeof origWriteControl === 'function' && !origWriteControl.__cbRelayWrapped) {
      var wrapped = function (mut, label) {
        try {
          var known = {};
          try { known = eval("typeof lastKnownState !== 'undefined' ? lastKnownState : {}") || {}; }
          catch (e2) {}
          var draft = { state: Object.assign({}, known) };
          mut(draft);
          relayFromDraft(draft, known);
          /* advance the diff baseline to what was just sent (audit
             Dec 12): lastKnownState was only updated by savePatch,
             so a toggle back to the value control.json held at page
             load diffed to nothing and never reached the channel */
          try { eval('lastKnownState = draft.state'); } catch (e3) {}
        } catch (e) { log('[relay] draft inspect failed: ' + e.message); }
        return origWriteControl.call(global, mut, label);
      };
      wrapped.__cbRelayWrapped = true;
      global.writeControl = wrapped;
    } else if (typeof origWriteControl !== 'function') {
      log('[relay] writeControl not found — relay send disabled, meter/mute still available');
    }

    /* ================= master mute ================= */
    function setMuteUI() {
      var b = $('cb-mute-btn');
      if (b) {
        b.textContent = masterMuted ? 'UNMUTE PROGRAM' : 'MUTE PROGRAM';
        b.style.background = masterMuted ? '#e03a3a' : '';
        b.style.color = masterMuted ? '#fff' : '';
        b.setAttribute('aria-pressed', masterMuted ? 'true' : 'false');
      }
      var d = $('cb-mute-deck-note');
      if (d) d.textContent = masterMuted ? 'Program is MUTED' : '';
      if (typeof global.drawDeck === 'function') { try { global.drawDeck(); } catch (e) {} }
    }
    function toggleMute(force) {
      masterMuted = typeof force === 'boolean' ? force : !masterMuted;
      setMuteUI();
      var patch = { masterMute: { muted: masterMuted, at: now() } };
      /* savePatch -> writeControl wrapper relays instantly + GitHub fallback */
      if (typeof global.__saveControlState === 'function')
        return global.__saveControlState(patch, masterMuted ? 'master mute' : 'master unmute');
      publishWithAck({ kind: 'mute', muted: masterMuted }, masterMuted ? 'MUTE' : 'UNMUTE');
      return Promise.resolve(true);
    }

    /* ================= meter lease =================
       While the meter panel is wanted+visible, renew a 45s lease
       every 30s (1 relay msg/30s — quota-trivial). Channel then
       publishes level ~2/s until its per-lease budget runs out
       or the lease lapses. */
    function sendLease() {
      publish({ kind: 'lease', until: now() + 45000 });
    }
    function setMeterWanted(want) {
      meterWanted = !!want;
      clearInterval(leaseTimer); leaseTimer = null;
      if (meterWanted && topic) {
        sendLease();
        leaseTimer = setInterval(function () {
          if (!document.hidden) sendLease();
        }, 30000);
      }
      updateMeterNote();
    }

    /* ================= subscribe up-topic ================= */
    var relayOnCbs = {};
    global.__relayOn = function (kind, cb) {
      if (typeof cb !== 'function') return;
      (relayOnCbs[kind] = relayOnCbs[kind] || []).push(cb);
    };
    function handleUp(env) {
      if (!env || env.v !== 1) return;
      if (env.kind === 'program' && env.program) {
        lastEventAt = now();
        chanLink = { at: now(), transport: transport, mqttUp: mqttUp,
          scene: env.program.now && env.program.now.s || null,
          lastReject: chanLink && chanLink.lastReject || null };
        (relayOnCbs.program || []).forEach(function (cb) {
          try { cb(env.program); } catch (e) {} });
        return;
      }
      if (env.kind === 'proof' && env.entry) {
        (relayOnCbs.proof || []).forEach(function (cb) {
          try { cb(env.entry); } catch (e) {}
        });
        return;
      }
      if (env.kind === 'level') {
        lastLevel = env; lastLevelAt = now(); stats.levels++;
        (relayOnCbs.level || []).forEach(function (cb) {
          try { cb(env); } catch (e) {} });
        if (typeof env.masterMute === 'boolean' && env.masterMute !== masterMuted) {
          masterMuted = env.masterMute; setMuteUI();
        }
      } else if (env.kind === 'sponsor') {
        stats.sponsors++;
        sponsorLog.unshift({ name: String(env.name || ''), at: Number(env.at) || now() });
        sponsorLog = sponsorLog.slice(0, 30);
        renderSponsorLog();
      } else if (env.kind === 'diag' || env.kind === 'state') {
        if (env.kind === 'state') lastState = env;
        lastEventAt = now();
        chanLink = { at: now(), transport: env.transport || null,
          mqttUp: !!env.mqttUp, scene: env.scene || null,
          lastReject: env.lastReject || null };
        if (env.ackId && pendingAcks[env.ackId]) { /* ping reply */
          var pp = pendingAcks[env.ackId]; delete pendingAcks[env.ackId];
          status('Relay ping OK — channel replied in ' +
            ((now() - pp.at) / 1000).toFixed(1) + 's. ' + chanLinkText());
        }
        if (typeof env.masterMute === 'boolean' && env.masterMute !== masterMuted) {
          masterMuted = env.masterMute; setMuteUI();
        }
        if (env.program) (relayOnCbs.program || []).forEach(function (cb) {
          try { cb(env.program); } catch (e) {} });
        (relayOnCbs.state || []).forEach(function (cb) {
          try { cb(env); } catch (e) {} });
        updateRelayDot();
      } else if (env.kind === 'ack') {
        stats.acks++;
        var p = pendingAcks[env.ackId];
        if (p) {
          delete pendingAcks[env.ackId];
          var ms = now() - p.at;
          if (String(env.result || '').indexOf('rejected:') === 0) {
            status('Channel REJECTED ' + p.label + ': ' + env.result.slice(9) +
              (env.skewMs != null ? ' (clock skew ' + Math.round(env.skewMs / 1000) +
                's — check the OBS PC clock)' : '') + '. ' + chanLinkText());
            var Lr = $('landing');
            if (Lr) { Lr.style.display = 'block';
              Lr.textContent = 'Rejected by channel: ' + env.result.slice(9); }
            return;
          }
          status('On air via relay in ' + (ms / 1000).toFixed(1) + 's: ' + p.label +
                 ' (' + (env.result || 'applied') + '). control.json copy deduped.');
          var L = $('landing');
          if (L) {
            L.style.display = 'block';
            L.textContent = 'Relay confirmed: ' + p.label + ' (' + ms + 'ms)';
            setTimeout(function () { L.style.display = 'none'; }, 5000);
          }
        }
      }
    }
    function handleFrame(data) {
      var frame;
      try { frame = JSON.parse(data); } catch (e) { return; }
      lastEventAt = now();
      if (!frame || frame.event !== 'message' || typeof frame.message !== 'string') return;
      try { handleUp(JSON.parse(frame.message)); } catch (e) {}
    }
    function scheduleReconnect() {
      if (!topic) return;
      clearTimeout(reconnectTimer);
      var wait = backoffMs + Math.floor(Math.random() * 500);
      backoffMs = Math.min(60000, backoffMs * 2);
      reconnectTimer = setTimeout(connect, wait);
    }
    function disconnect() {
      clearTimeout(reconnectTimer);
      if (es) { try { es.onmessage = es.onerror = es.onopen = null; es.close(); } catch (e) {} es = null; }
      if (ws) { try { ws.onmessage = ws.onerror = ws.onclose = ws.onopen = null; ws.close(); } catch (e) {} ws = null; }
      relayUp = false; transport = null; updateRelayDot();
    }
    function connect() {
      disconnect();
      if (!topic) { updateRelayDot(); return; }
      lastEventAt = now();
      if (sseFailures < 2 && ES) {
        transport = 'sse';
        try { es = new ES(server + '/' + topic + '-up' + (topic !== DEFAULT_TOPIC ? ',' + DEFAULT_TOPIC + '-up' : '') + '/sse'); }
        catch (e) { sseFailures++; scheduleReconnect(); return; }
        var opened = false;
        es.onopen = function () { opened = true; relayUp = true; backoffMs = 1000;
          lastEventAt = now(); updateRelayDot(); };
        es.onmessage = function (e) { handleFrame(e.data); };
        es.onerror = function () {
          if (!opened) sseFailures++;
          relayUp = false; updateRelayDot();
          try { es.close(); } catch (e) {} es = null;
          scheduleReconnect();
        };
      } else if (WS) {
        transport = 'ws';
        try { ws = new WS(server.replace(/^http/, 'ws') + '/' + topic + '-up' + (topic !== DEFAULT_TOPIC ? ',' + DEFAULT_TOPIC + '-up' : '') + '/ws'); }
        catch (e) { scheduleReconnect(); return; }
        ws.onopen = function () { relayUp = true; backoffMs = 1000; lastEventAt = now(); updateRelayDot(); };
        ws.onmessage = function (e) { handleFrame(e.data); };
        ws.onerror = function () { try { ws.close(); } catch (e) {} };
        ws.onclose = function () { relayUp = false; ws = null; updateRelayDot(); scheduleReconnect(); };
      }
      updateRelayDot();
    }
    setInterval(updateRelayDot, 5000); /* beacon age tick */
    setInterval(function () { /* watchdog */
      if (topic && (es || ws) && now() - lastEventAt > 100000) {
        sseFailures = 0; connect();
      }
    }, 15000);

    /* ================= UI injection ================= */
    function updateRelayDot() {
      var d = $('cb-relay-dot'), t = $('cb-relay-text');
      if (!d) return;
      var chanFresh = chanLink && now() - chanLink.at < 180000;
      d.style.background = chanFresh ? '#2fae57' : (relayUp || mqttUp) ? '#e0a83a' : '#e03a3a';
      if (t) t.textContent = 'Relay: ' + ((relayUp || mqttUp)
          ? 'instant (' + (mqttUp ? 'mqtt' : transport) + ')' : 'connecting…') +
        ' · ' + chanLinkText();
    }
    function updateMeterNote() {
      var n = $('cb-meter-note');
      if (!n) return;
      if (!topic) n.textContent = 'Relay topic missing (should not happen — reload).';
      else if (!meterWanted) n.textContent = 'Meter off. Turn it on to lease ~2/s levels from the channel (budget-capped on free ntfy).';
      else n.textContent = 'Meter leasing. Free ntfy quota caps each lease (~55s at 2/s); toggle off/on for a fresh lease. Self-hosted ntfy = continuous.';
    }
    function renderSponsorLog() {
      var box = $('cb-sponsor-log');
      if (!box) return;
      if (!sponsorLog.length) {
        box.innerHTML = '<span class="note">No sponsor airings received yet this session.</span>';
        return;
      }
      box.innerHTML = sponsorLog.map(function (s) {
        return '<div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--edge)">' +
          '<b>' + esc(s.name) + '</b><span class="note">' +
          new Date(s.at).toLocaleTimeString() + '</span></div>';
      }).join('');
    }

    function injectUI() {
      /* menubar relay dot */
      var conn = $('conn');
      if (conn && !$('cb-relay-dot')) {
        var wrap = document.createElement('span');
        wrap.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px;color:var(--dim)';
        wrap.innerHTML = '<span id="cb-relay-dot" style="width:11px;height:11px;border-radius:50%;background:#666;display:inline-block"></span>' +
          '<span id="cb-relay-text">Relay: …</span>';
        conn.insertBefore(wrap, conn.firstChild);
      }
      /* big MUTE in transition bar */
      var trans = $('transbar');
      if (trans && !$('cb-mute-btn')) {
        var b = document.createElement('button');
        b.id = 'cb-mute-btn';
        b.textContent = 'MUTE PROGRAM';
        b.title = 'Master mute: silences all channel video/cue audio (relay instant, control.json fallback)';
        b.style.cssText = 'font-size:17px;font-weight:900;padding:16px 26px;border-radius:12px';
        b.onclick = function () { toggleMute(); };
        trans.appendChild(b);
        var note = document.createElement('span');
        note.id = 'cb-mute-deck-note';
        note.style.cssText = 'color:var(--red);font-weight:800';
        trans.appendChild(note);
      }
      /* meter panel in Cues tab */
      var cues = $('tab-cues');
      if (cues && !$('cb-meter-panel')) {
        var panel = document.createElement('div');
        panel.id = 'cb-meter-panel';
        panel.innerHTML =
          '<h3>Program audio (from channel)</h3>' +
          '<canvas id="cb-pgm-meter" width="720" height="54" style="width:100%;height:54px;background:#0a101a;border:1px solid var(--edge);border-radius:8px"></canvas>' +
          '<div style="display:flex;justify-content:space-between;gap:10px;margin-top:6px">' +
          '<span class="note" id="cb-pgm-src">Source: —</span>' +
          '<span class="note" id="cb-pgm-db">— dB</span></div>' +
          '<label class="chk"><input type="checkbox" id="cb-meter-on"> Program meter on (leases channel levels)</label>' +
          '<p class="note" id="cb-meter-note"></p>' +
          '<h3>Local cue / preview</h3>' +
          '<canvas id="cb-cue-meter" width="720" height="34" style="width:100%;height:34px;background:#0a101a;border:1px solid var(--edge);border-radius:8px"></canvas>' +
          '<p class="note" id="cb-cue-src">Cue meter: idle (fires with local cue preview).</p>' +
          '<h3>Sponsor airings (relay)</h3><div id="cb-sponsor-log"></div>';
        cues.appendChild(panel);
        $('cb-meter-on').addEventListener('change', function () {
          setMeterWanted(this.checked);
        });
        renderSponsorLog();
      }
      /* settings panel */
      var settings = $('tab-settings');
      if (settings && !$('cb-relay-settings')) {
        var sp = document.createElement('div');
        sp.id = 'cb-relay-settings';
        sp.innerHTML =
          '<h3>Instant relay (ntfy)</h3>' +
          '<p class="note">Instant TAKE/mute/cues via ntfy.sh — <b>built in, no token or setup needed</b>. ' +
          'control.json (GitHub token) is optional persistence/fallback only. ' +
          '<b>Protection (Dec 13):</b> commands are HMAC-signed, the channel rejects unsigned/replayed ' +
          '(older than 3 min) messages, rate-limits bursts, and only accepts an allowlist of state keys — ' +
          'so knowing the topic alone (or a generic ntfy app) no longer cuts/mutes. <b>Honest limit:</b> ' +
          'the signing key sits in these <b>public</b> pages, so someone who reads the source can still forge ' +
          'commands until you rotate the topic (rotating needs a working token so the channel learns the new ' +
          'topic). Real authentication needs a self-hosted ntfy with accounts. ' +
          'Severe warnings + live Congress still outrank relay TAKEs.</p>' +
          '<label>Relay topic</label>' +
          '<input id="cb-relay-topic" readonly placeholder="(none — generate one)">' +
          '<div class="row" style="margin-top:12px;flex-wrap:wrap">' +
          '<button class="big" id="cb-relay-gen">Use built-in topic</button>' +
          '<button id="cb-relay-rotate">Rotate topic</button>' +
          '<button id="cb-relay-test">Test relay (ping)</button>' +
          '<button id="cb-relay-forget">Forget on this browser</button></div>' +
          '<label>Relay server (blank = ntfy.sh; self-hosted removes quota)</label>' +
          '<input id="cb-relay-server" placeholder="https://ntfy.sh">' +
          '<p class="note" id="cb-relay-state" style="margin-top:8px"></p>';
        settings.appendChild(sp);
        $('cb-relay-topic').value = topic || '';
        $('cb-relay-server').value = server === 'https://ntfy.sh' ? '' : server;
        $('cb-relay-gen').onclick = function () { saveTopic(DEFAULT_TOPIC); };
        $('cb-relay-rotate').onclick = function () {
          if (confirm('Rotate relay topic? The channel relearns it on its next control.json poll (publish + up to ~90s). Instant control pauses until then; 30-90s fallback keeps working.'))
            saveTopic('cb-' + randHex(16));
        };
        $('cb-relay-test').onclick = function () {
          if (!topic) topic = DEFAULT_TOPIC;
          publishWithAck({ kind: 'ping' }, 'ping');
          status('Relay ping sent — channel state reply should land in ~1s (watch the relay dot / sponsor log).');
        };
        $('cb-relay-forget').onclick = function () {
          localStorage.removeItem('cb_relay_topic');
          topic = DEFAULT_TOPIC; sseFailures = 0; connect();
          $('cb-relay-topic').value = topic;
          relayStateText();
          status('Back to the built-in relay topic. Live control still works, no token needed.');
        };
        $('cb-relay-server').addEventListener('change', function () {
          var v = this.value.trim().replace(/\/+$/, '');
          if (v && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(v)) {
            status('Relay server must be https://host — not saved.'); return;
          }
          server = v || 'https://ntfy.sh';
          localStorage.setItem('cb_relay_server', server);
          sseFailures = 0; connect();
          if (typeof global.__saveControlState === 'function')
            global.__saveControlState({ relayServer: server }, 'relay server');
          status('Relay server: ' + server + ' (channel picks it up via control.json).');
        });
        relayStateText();
      }
      updateRelayDot(); updateMeterNote(); setMuteUI();
    }
    function relayStateText() {
      var el = $('cb-relay-state');
      if (!el) return;
      el.textContent = topic === DEFAULT_TOPIC
        ? 'Built-in topic active on both pages — TAKE is instant with no token and no setup. Rotate only if abused (needs token so channel learns the new topic).'
        : 'Custom topic active. Channel learns it via control.json poll after a successful token save.';
    }
    function saveTopic(t) {
      if (!TOPIC_RE.test(t)) { status('Bad topic shape.'); return; }
      topic = t;
      localStorage.setItem('cb_relay_topic', topic);
      var inp = $('cb-relay-topic'); if (inp) inp.value = topic;
      sseFailures = 0; connect();
      relayStateText();
      if (typeof global.__saveControlState === 'function') {
        global.__saveControlState({ relayTopic: topic, relayServer: server }, 'relay topic')
          .then(function (ok) {
            status(ok ? 'Relay topic saved. Channel learns it in ~30-90s, then TAKE is instant.'
                      : 'Topic saved locally; GitHub save failed (optional). Built-in topic still works — use "Use built-in topic" to go back.');
          });
      } else {
        status('Topic saved locally; save-state hook missing, channel cannot learn it.');
      }
    }

    /* adopt topic from published control.json if this browser has none */
    if (!topic && fetchFn) {
      fetchFn('control.json?t=' + now(), { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var t = j && j.state && j.state.relayTopic;
          if (t && TOPIC_RE.test(t) && !topic) {
            topic = t;
            localStorage.setItem('cb_relay_topic', topic);
            var inp = $('cb-relay-topic'); if (inp) inp.value = topic;
            connect(); relayStateText();
            status('Relay topic adopted from control.json.');
          }
          var mm = j && j.state && j.state.masterMute;
          if (mm && typeof mm.muted === 'boolean') { masterMuted = mm.muted; setMuteUI(); }
        }).catch(function () {});
    }

    /* ================= meters (canvas) ================= */
    function drawMeter(canvas, db, peakDb, stale, label) {
      if (!canvas) return;
      var ctx = canvas.getContext('2d');
      var W = canvas.width, H = canvas.height;
      ctx.fillStyle = '#0a101a'; ctx.fillRect(0, 0, W, H);
      /* scale -60..0 dB */
      function x(d) { return Math.max(0, Math.min(1, (d + 60) / 60)) * W; }
      ctx.fillStyle = 'rgba(255,255,255,.08)';
      [-40, -30, -20, -12, -6].forEach(function (d) { ctx.fillRect(x(d), 0, 1, H); });
      ctx.fillStyle = 'rgba(147,165,186,.9)';
      ctx.font = '11px Arial'; ctx.textAlign = 'center';
      [-40, -30, -20, -12, -6, 0].forEach(function (d) {
        ctx.fillText(String(d), Math.min(W - 10, x(d)), H - 4);
      });
      if (db == null) {
        ctx.fillStyle = 'rgba(147,165,186,.95)';
        ctx.font = 'bold 15px Arial';
        ctx.fillText(label || 'no level', W / 2, H / 2);
        return;
      }
      var grad = ctx.createLinearGradient(0, 0, W, 0);
      grad.addColorStop(0, '#2fae57'); grad.addColorStop(0.78, '#2fae57');
      grad.addColorStop(0.9, '#f5b921'); grad.addColorStop(1, '#e03a3a');
      ctx.globalAlpha = stale ? 0.35 : 1;
      ctx.fillStyle = grad;
      ctx.fillRect(0, 6, x(db), H - 24);
      if (peakDb != null) {
        ctx.fillStyle = peakDb > -3 ? '#e03a3a' : '#fff';
        ctx.fillRect(Math.max(0, x(peakDb) - 2), 4, 3, H - 20);
      }
      ctx.globalAlpha = 1;
      if (stale) {
        ctx.fillStyle = '#f5b921'; ctx.font = 'bold 13px Arial';
        ctx.fillText('STALE', W / 2, 16);
      }
    }
    var pgmPeakHold = null, pgmPeakAt = 0;
    function drawProgram() {
      var canvas = $('cb-pgm-meter');
      if (!canvas) return;
      var stale = !lastLevel || now() - lastLevelAt > 3000;
      var db = lastLevel ? lastLevel.db : null;
      var peak = lastLevel ? lastLevel.peakDb : null;
      if (peak != null && (pgmPeakHold == null || peak >= pgmPeakHold || now() - pgmPeakAt > 2000)) {
        pgmPeakHold = peak; pgmPeakAt = now();
      }
      var label = !topic ? 'relay not set up'
        : !meterWanted ? 'meter off'
        : !lastLevel ? 'waiting for channel…'
        : lastLevel.masterMute ? 'MASTER MUTED'
        : lastLevel.meter === 'state-only'
          ? (lastLevel.playing ? 'playing (level unavailable: ' + (lastLevel.src || 'source') + ')' : 'nothing playing')
          : null;
      drawMeter(canvas, label && db == null ? null : db, pgmPeakHold, stale, label);
      var src = $('cb-pgm-src'), dbEl = $('cb-pgm-db');
      if (src) src.textContent = 'Source: ' + (lastLevel
        ? ((lastLevel.scene || '—') + ' / ' + (lastLevel.src || '—') +
           (lastLevel.muted ? ' (muted)' : '') +
           (lastLevel.meter === 'state-only' ? ' — state only, no analyser for this source' : ''))
        : '—');
      if (dbEl) dbEl.textContent = db == null ? '— dB'
        : db.toFixed(1) + ' dB' + (peak != null ? '  peak ' + peak.toFixed(1) : '') +
          (stale ? '  (stale ' + Math.round((now() - lastLevelAt) / 1000) + 's)' : '');
    }

    /* local cue metering: real analyser on the local cue Audio element. */
    var actx = null, cueAnalyser = null, cueMeteredEl = null, cueBuf = null;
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
    function localLevel() {
      var el = null, what = null;
      try { el = eval("typeof localCue !== 'undefined' ? localCue : null"); } catch (e) {}
      if (el && !el.paused && !el.ended) what = 'cue';
      /* Preview monitor removed Dec 13 2026: cue metering only. */
      if (!el) return { db: null, label: 'idle' };
      var ctx = ensureCtx();
      if (!ctx || ctx.state !== 'running')
        return { db: null, label: what + ' playing (tap page to enable meter)' };
      if (cueMeteredEl !== el) {
        if (el.__cbRelayMetered) return { db: null, label: what + ' playing (already metered)' };
        try {
          var srcNode = ctx.createMediaElementSource(el);
          cueAnalyser = ctx.createAnalyser(); cueAnalyser.fftSize = 2048;
          srcNode.connect(cueAnalyser); cueAnalyser.connect(ctx.destination);
          el.__cbRelayMetered = true; cueMeteredEl = el;
        } catch (e) {
          return { db: null, label: what + ' playing (meter attach failed — state only)' };
        }
      }
      if (!cueBuf || cueBuf.length !== cueAnalyser.fftSize) cueBuf = new Float32Array(cueAnalyser.fftSize);
      cueAnalyser.getFloatTimeDomainData(cueBuf);
      var sum = 0, peak = 0;
      for (var j = 0; j < cueBuf.length; j++) {
        sum += cueBuf[j] * cueBuf[j];
        var a = Math.abs(cueBuf[j]); if (a > peak) peak = a;
      }
      var rms = Math.sqrt(sum / cueBuf.length);
      return {
        db: rms > 0 ? Math.max(-60, 20 * Math.log10(rms)) : -60,
        peakDb: peak > 0 ? Math.max(-60, 20 * Math.log10(peak)) : -60,
        label: what
      };
    }
    setInterval(function () {
      if (document.hidden) return;
      drawProgram();
      var c = $('cb-cue-meter');
      if (c) {
        var lv = localLevel();
        drawMeter(c, lv.db, lv.peakDb, false, lv.db == null ? lv.label : null);
        var s = $('cb-cue-src');
        if (s) s.textContent = 'Local: ' + lv.label +
          (lv.db != null ? ' ' + lv.db.toFixed(1) + ' dB' : '');
      }
    }, 100);

    /* ================= Stream Deck key =================
       MUTE key appended to Page 1 Scenes (15th slot, was empty)
       and Page 3 Cues. Label flips MUTE/UNMUTE on redraw;
       toggleMute() calls drawDeck(). */
    var muteKey = {
      get label() { return masterMuted ? 'UNMUTE' : 'MUTE'; },
      bg: '#a02020',
      run: function () { toggleMute(); },
      state: function () { return masterMuted ? 'pgm' : ''; }
    };
    if (typeof global.deckActions === 'function' && !global.deckActions.__cbRelayWrapped) {
      var origDeckActions = global.deckActions;
      var wrappedDeck = function (page) {
        var acts = origDeckActions(page);
        var hasMute = acts.some(function (a) {
          return a && (a.label === 'MUTE' || a.label === 'UNMUTE'); });
        if (!hasMute && (page === 0 || page === 2) && acts.length < 15)
          acts = acts.concat([muteKey]);
        return acts;
      };
      wrappedDeck.__cbRelayWrapped = true;
      global.deckActions = wrappedDeck;
    }
    /* keyboard: M = master mute (existing hotkeys untouched) */
    document.addEventListener('keydown', function (e) {
      var t = (e.target && e.target.tagName) || '';
      if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') return;
      if (e.target && e.target.isContentEditable) return;
      if (e.key && e.key.toLowerCase() === 'm' && !e.metaKey && !e.ctrlKey && !e.altKey) toggleMute();
    });

    injectUI();
    connect();

    return {
      toggleMute: toggleMute,
      isMuted: function () { return masterMuted; },
      publish: publish,
      setMeterWanted: setMeterWanted,
      deckKey: muteKey,
      sponsorLog: function () { return sponsorLog.slice(); },
      stats: function () {
        return Object.assign({}, stats, { topic: topic ? 'set' : null,
          relayUp: relayUp, transport: transport, masterMuted: masterMuted });
      }
    };
  }

  global.CoastBeaconRelayControl = { start: start };
  if (typeof module !== 'undefined' && module.exports) module.exports = { start: start };
})(typeof window !== 'undefined' ? window : globalThis);
