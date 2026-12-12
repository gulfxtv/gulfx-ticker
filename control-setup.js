/* ============================================================
   Coast Beacon — SETUP WIZARD (control)
   Snippet only: does NOT edit control.html. Auto-starts when
   #dock exists (adds a "Setup" tab, same convention as
   control-audience.js / control-ads.js), or mount anywhere:
     <script src="control-setup.js"></script>
     window.CBSetup.mount(el)   -> render panel inside el
     window.CBSetup.status()    -> {done,total,steps:{id:{done,at,detail}}}
   Alias: window.CoastBeaconSetup (same object).

   HONESTY RULE: a step is marked done ONLY on verified success
   (relay round-trip nonce received, GitHub GET 200, test alert
   accepted AND user confirms phone buzzed, camera frames seen,
   Stream Deck detected) or an explicit manual checkbox
   (OBS cache, guest). Progress: localStorage cb_setup_v1.
   Reconciled on load: if the relay/alert topic or GitHub token
   disappears, that step un-marks itself.
   Secrets: GitHub token -> localStorage cb_control_token only
   (the existing control.html key), saved ONLY after a verified
   GET, never logged, never put in control state. Topics follow
   the existing modules: cb_relay_topic / cb_alert_topic +
   state.relayTopic / state.alertTopic via __saveControlState.
   ============================================================ */
(function (global) {
  'use strict';
  var LS = 'cb_setup_v1';
  var STEPS = ['relay', 'github', 'alerts', 'obs', 'deck', 'camera', 'guest'];

  function lsGet(k) { try { return global.localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); } catch (e) {} }
  function randHex(bytes) {
    var a = new Uint8Array(bytes);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(a);
    else for (var i = 0; i < bytes; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(a, function (b) {
      return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function server() {
    return (lsGet('cb_relay_server') || 'https://ntfy.sh').replace(/\/+$/, '');
  }
  function loadProgress() {
    var p = null;
    try { p = JSON.parse(lsGet(LS) || 'null'); } catch (e) {}
    if (!p || typeof p !== 'object' || !p.steps) p = { steps: {} };
    /* reconcile: done steps whose underlying thing vanished un-mark */
    if (p.steps.relay && p.steps.relay.done && !lsGet('cb_relay_topic')) delete p.steps.relay;
    if (p.steps.github && p.steps.github.done && !lsGet('cb_control_token')) delete p.steps.github;
    if (p.steps.alerts && p.steps.alerts.done && !lsGet('cb_alert_topic')) delete p.steps.alerts;
    return p;
  }
  var progress = loadProgress();
  function saveProgress() { lsSet(LS, JSON.stringify(progress)); }
  function mark(id, detail) {
    progress.steps[id] = { done: true, at: Date.now(), detail: detail || '' };
    saveProgress(); paintAll();
  }
  function unmark(id) { delete progress.steps[id]; saveProgress(); paintAll(); }
  function status() {
    var out = { done: 0, total: STEPS.length, steps: {} };
    STEPS.forEach(function (id) {
      var s = progress.steps[id];
      out.steps[id] = s && s.done
        ? { done: true, at: s.at, detail: s.detail || '' } : { done: false };
      if (out.steps[id].done) out.done++;
    });
    return out; /* no topics/token values, ever */
  }

  var painters = [];
  function paintAll() { painters.forEach(function (f) { try { f(); } catch (e) {} }); }

  function injectCSS(doc) {
    if (doc.getElementById('cbsetup-css')) return;
    var st = doc.createElement('style'); st.id = 'cbsetup-css';
    st.textContent =
      '.cbsetup .step{border:1px solid var(--edge,#24344a);border-radius:12px;padding:14px 16px;margin:12px 0;background:var(--panel2,#1a2a3d)}' +
      '.cbsetup .step.done{border-color:var(--grn,#2fae57)}' +
      '.cbsetup .step h4{margin:0 0 6px;font-size:16px}' +
      '.cbsetup .badge{display:inline-block;font-size:11px;font-weight:800;letter-spacing:1px;padding:3px 9px;border-radius:20px;background:#0a101a;color:var(--dim,#93a5ba);border:1px solid var(--edge,#24344a);vertical-align:2px;margin-left:8px}' +
      '.cbsetup .step.done .badge{background:var(--grn,#2fae57);color:#fff;border-color:var(--grn,#2fae57)}' +
      '.cbsetup .bar{height:12px;background:#0a101a;border:1px solid var(--edge,#24344a);border-radius:8px;overflow:hidden;margin:8px 0}' +
      '.cbsetup .bar i{display:block;height:100%;background:var(--acc,#f5b921);width:0;transition:width .3s}' +
      '.cbsetup .msg{font-size:13px;margin-top:8px;white-space:pre-wrap}' +
      '.cbsetup .msg.ok{color:var(--grn,#2fae57);font-weight:700}' +
      '.cbsetup .msg.bad{color:var(--red,#e03a3a);font-weight:700}' +
      '.cbsetup video{width:100%;max-width:420px;aspect-ratio:16/9;background:#000;border-radius:10px;display:none;margin-top:10px}' +
      '@media(max-width:640px){.cbsetup .row{flex-wrap:wrap}}';
    (doc.head || doc.body).appendChild(st);
  }

  function buildPanel(doc, host) {
    injectCSS(doc);
    host.classList.add('cbsetup');
    host.innerHTML =
      '<h3>Setup wizard</h3>' +
      '<p class="note">One-time setup, in order. A step checks off only when it is <b>verified working</b> ' +
      '(or you tick the explicit manual box). Progress is saved on this browser.</p>' +
      '<div class="bar"><i data-p="bar"></i></div>' +
      '<p class="note" data-p="count"></p>' +

      '<div class="step" data-step="relay"><h4>1. Instant relay <span class="badge">NOT DONE</span></h4>' +
      '<p class="note">Makes TAKE / mute / cues land in ~1s instead of 30–90s (ntfy). ' +
      'The topic is written into control.json in the <b>public</b> repo — on ntfy the topic is the password, ' +
      'so anyone who reads it could cut/mute until you rotate it (Settings → Instant relay). ' +
      'Your GitHub token is never exposed. Severe warnings + live Congress still outrank relay.</p>' +
      '<label>Relay topic</label><input data-p="relay-topic" readonly placeholder="(none yet)">' +
      '<div class="row" style="margin-top:12px;flex-wrap:wrap">' +
      '<button class="big" data-p="relay-gen">Generate topic</button>' +
      '<button data-p="relay-test">Test relay (round-trip)</button></div>' +
      '<p class="msg" data-p="relay-msg"></p></div>' +

      '<div class="step" data-step="github"><h4>2. GitHub token <span class="badge">NOT DONE</span></h4>' +
      '<p class="note">Lets this control room write control.json (the 30–90s fallback path, and how the channel ' +
      'learns topics). Make one: <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">' +
      'github.com → Settings → Developer settings → Fine-grained tokens</a>. Repository: <b>only gulfxtv/gulfx-ticker</b>. ' +
      'Permission: <b>Contents read/write</b>. Nothing else. The token is stored <b>only in this browser</b>, ' +
      'saved only after the test below passes, and never shown again.</p>' +
      '<label>GitHub token</label><input data-p="gh-token" type="password" placeholder="github_pat_..." autocomplete="off">' +
      '<div class="row" style="margin-top:12px;flex-wrap:wrap">' +
      '<button class="big" data-p="gh-test">Test + save token</button>' +
      '<button data-p="gh-test-saved">Test saved token</button></div>' +
      '<p class="msg" data-p="gh-msg"></p></div>' +

      '<div class="step" data-step="alerts"><h4>3. Phone alerts <span class="badge">NOT DONE</span></h4>' +
      '<p class="note">Severe-weather / heartbeat-lost / guest alerts to your phone via the free <b>ntfy</b> app ' +
      '(App Store / Google Play). 1) Generate the alert topic. 2) In the app tap <b>+</b> and subscribe to it ' +
      '(or open the subscribe link on the phone). 3) Send the test and confirm the phone buzzed. ' +
      'Separate from the relay topic: this one can never send commands.</p>' +
      '<label>Alert topic</label><input data-p="alert-topic" readonly placeholder="(none yet)">' +
      '<p class="note" data-p="alert-link" style="margin-top:8px"></p>' +
      '<div class="row" style="margin-top:12px;flex-wrap:wrap">' +
      '<button class="big" data-p="alert-gen">Generate topic</button>' +
      '<button data-p="alert-test">Send test alert</button></div>' +
      '<label class="chk"><input type="checkbox" data-p="alert-buzzed" disabled> It buzzed on my phone</label>' +
      '<p class="msg" data-p="alert-msg"></p></div>' +

      '<div class="step" data-step="obs"><h4>4. OBS cache refresh <span class="badge">NOT DONE</span></h4>' +
      '<p class="note">After any channel update, OBS can keep serving the old cached page. In OBS: ' +
      'right-click the Coast Beacon <b>Browser Source → Refresh cache of current page</b> ' +
      '(or select it → Properties → “Refresh cache of current page”). Do this once now so OBS is on the current build, ' +
      'and again after future channel updates if something looks stale.</p>' +
      '<label class="chk"><input type="checkbox" data-p="obs-done"> I refreshed the OBS browser-source cache</label></div>' +

      '<div class="step" data-step="deck"><h4>5. Stream Deck <span class="badge">NOT DONE</span></h4>' +
      '<p class="note">Plug the deck in via USB and connect it in the <b>Stream Deck</b> tab ' +
      '(WebHID — Chrome/Edge on desktop only; Safari/iPhone cannot). This step checks off when a deck is actually detected.</p>' +
      '<div class="row" style="flex-wrap:wrap"><button class="big" data-p="deck-check">Check for Stream Deck</button>' +
      '<button data-p="deck-tab">Open Stream Deck tab</button></div>' +
      '<p class="msg" data-p="deck-msg"></p></div>' +

      '<div class="step" data-step="camera"><h4>6. Camera test <span class="badge">NOT DONE</span></h4>' +
      '<p class="note">Tests the camera on <b>this device</b> (the browser will ask permission; nothing is sent anywhere, ' +
      'preview stops right after). For the on-air camera, also confirm it shows in OBS / the Camera tab receiver.</p>' +
      '<div class="row" style="flex-wrap:wrap"><button class="big" data-p="cam-test">Test camera</button>' +
      '<button data-p="cam-stop">Stop preview</button></div>' +
      '<video data-p="cam-video" playsinline muted></video>' +
      '<p class="msg" data-p="cam-msg"></p></div>' +

      '<div class="step" data-step="guest"><h4>7. Guest test <span class="badge">NOT DONE</span></h4>' +
      '<p class="note">Send the guest link to a second phone/person, exchange the code in the receiver that will ' +
      'actually air (OBS Browser Source <b>camera.html?mode=receive</b> via Interact, or the channel receiver — ' +
      'a code exchanged in a preview tab does not transfer), then Show on air from the Camera tab and confirm ' +
      'you can see <b>and hear</b> the guest. Same Wi-Fi works best.</p>' +
      '<label>Guest link</label><div class="row"><input data-p="guest-link" readonly>' +
      '<button class="big" style="flex:0 0 auto" data-p="guest-copy">Copy</button></div>' +
      '<div class="row" style="margin-top:12px;flex-wrap:wrap"><button data-p="guest-tab">Open Camera tab</button></div>' +
      '<label class="chk"><input type="checkbox" data-p="guest-done"> Guest connected — seen and heard in the receiver</label></div>' +

      '<div class="row" style="margin-top:16px;flex-wrap:wrap">' +
      '<button data-p="reset">Reset wizard progress</button></div>' +
      '<p class="note" style="margin-top:10px">Reset only clears these checkmarks on this browser — ' +
      'it does not delete topics or the token (Settings tab handles those).</p>';

    var q = function (n) { return host.querySelector('[data-p="' + n + '"]'); };
    function setMsg(n, text, cls) {
      var el = q(n); if (!el) return;
      el.textContent = text; el.className = 'msg' + (cls ? ' ' + cls : '');
    }
    function paint() {
      var s = status();
      q('bar').style.width = Math.round(s.done / s.total * 100) + '%';
      q('count').textContent = s.done + ' of ' + s.total + ' steps verified done' +
        (s.done === s.total ? ' — setup complete.' : '.');
      STEPS.forEach(function (id) {
        var el = host.querySelector('[data-step="' + id + '"]');
        if (!el) return;
        el.classList.toggle('done', s.steps[id].done);
        var b = el.querySelector('.badge');
        if (b) b.textContent = s.steps[id].done
          ? 'DONE ' + new Date(s.steps[id].at).toLocaleDateString() : 'NOT DONE';
      });
      q('relay-topic').value = lsGet('cb_relay_topic');
      q('alert-topic').value = lsGet('cb_alert_topic');
      var at = lsGet('cb_alert_topic');
      q('alert-link').innerHTML = at
        ? 'Subscribe link: <a href="' + server() + '/' + at + '" target="_blank" rel="noopener">' +
          server() + '/' + at + '</a>'
        : 'No alert topic yet — Generate one, then subscribe the phone.';
      if (s.steps.obs.done) q('obs-done').checked = true;
      if (s.steps.guest.done) q('guest-done').checked = true;
      if (s.steps.alerts.done) { q('alert-buzzed').disabled = false; q('alert-buzzed').checked = true; }
    }
    painters.push(paint);

    /* ---- 1. relay ---- */
    q('relay-gen').onclick = function () {
      var existing = lsGet('cb_relay_topic');
      if (existing && !global.confirm('A relay topic already exists. Generate a NEW one? ' +
        'Instant control pauses until the channel relearns it (~30–90s after save) and this page reloads.')) return;
      var topic = 'cb-' + randHex(16);
      lsSet('cb_relay_topic', topic);
      unmark('relay'); paint();
      if (typeof global.__saveControlState === 'function') {
        global.__saveControlState({ relayTopic: topic, relayServer: server() }, 'relay topic (setup)')
          .then(function (ok) {
            setMsg('relay-msg', ok
              ? 'Topic generated + saved to control.json. Channel learns it in ~30–90s. ' +
                'Reload this control room so the relay module picks it up, then run the test.'
              : 'Topic saved on this browser, but the control.json write failed (token step below?) — ' +
                'the channel cannot learn it yet. Do step 2, then Generate again or use Settings → Instant relay.', ok ? 'ok' : 'bad');
          }).catch(function () { setMsg('relay-msg', 'control.json write failed — do step 2 (token) first.', 'bad'); });
      } else {
        setMsg('relay-msg', 'Topic saved on this browser. Save-state hook missing (control.html not loaded?) — ' +
          'the channel cannot learn it from here.', 'bad');
      }
    };
    q('relay-test').onclick = function () {
      var topic = lsGet('cb_relay_topic');
      if (!topic) { setMsg('relay-msg', 'Generate a relay topic first.', 'bad'); return; }
      if (!global.EventSource) { setMsg('relay-msg', 'EventSource not supported in this browser — cannot test.', 'bad'); return; }
      /* Round-trip on the UP topic with a nonce: proves publish+subscribe
         work, sends NO command to the channel (unknown kind, ignored). */
      var nonce = randHex(8), done = false;
      setMsg('relay-msg', 'Testing… subscribing, then publishing a test ping (10s timeout).');
      var es;
      try { es = new global.EventSource(server() + '/' + topic + '-up/sse'); }
      catch (e) { setMsg('relay-msg', 'FAIL: could not open relay subscription.', 'bad'); return; }
      var timer = setTimeout(function () { finish(false, 'FAIL: no round-trip in 10s. Check network / ntfy quota (free = 250/day/IP), then retry.'); }, 10000);
      function finish(ok, text) {
        if (done) return; done = true; clearTimeout(timer);
        try { es.close(); } catch (e) {}
        if (ok) mark('relay', 'round-trip verified');
        setMsg('relay-msg', text, ok ? 'ok' : 'bad');
      }
      es.onopen = function () {
        fetch(server() + '/' + topic + '-up', { method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ v: 1, kind: 'setup-test', nonce: nonce }) })
          .then(function (r) {
            if (r && r.status === 429) finish(false, 'FAIL: ntfy rate-limited (free quota). Wait, or self-host ntfy.');
          }).catch(function () { /* simple POST may still have sent; the nonce decides */ });
      };
      es.onmessage = function (e) {
        try {
          var frame = JSON.parse(e.data);
          if (frame.event !== 'message') return;
          var env = JSON.parse(frame.message);
          if (env.kind === 'setup-test' && env.nonce === nonce)
            finish(true, 'PASS: relay round-trip verified just now. (Channel still needs ~30–90s to learn a brand-new topic.)');
        } catch (err) {}
      };
      es.onerror = function () { if (!done) setMsg('relay-msg', 'Relay connection error — still waiting for the ping until timeout…'); };
    };

    /* ---- 2. github ---- */
    var TOKEN_FIX = 'Fix: github.com \u2192 Settings \u2192 Developer settings \u2192 Fine-grained tokens \u2192 edit token \u2192 ' +
      'Repository access: Only select repositories \u2192 gulfxtv/gulfx-ticker \u2192 Permissions \u2192 Contents: Read and write \u2192 Update. ' +
      'If already set that way, regenerate the token, then re-paste it here.';
    function ghTest(tok) {
      /* Read + WRITE check (a read-only token passes a GET but TAKE
         fails 403 on PUT). Write probe uses a bogus sha: writes
         nothing; write-allowed -> 409/422, read-only -> 403. */
      var H = { 'Accept': 'application/vnd.github+json',
                'Authorization': 'Bearer ' + tok,
                'X-GitHub-Api-Version': '2022-11-28' };
      return fetch('https://api.github.com/repos/gulfxtv/gulfx-ticker', { headers: H })
        .then(function (r) {
          if (!r.ok) return { read: false, write: false, code: r.status };
          return r.json().then(function (j) {
            if (j && j.permissions && j.permissions.push === false)
              return { read: true, write: false, code: 403 };
            return fetch('https://api.github.com/repos/gulfxtv/gulfx-ticker/contents/control.json', {
              method: 'PUT', headers: H,
              body: JSON.stringify({ message: 'Coast Beacon token write check (no change)',
                content: btoa('{}'), sha: '0000000000000000000000000000000000000000' })
            }).then(function (pr) {
              if (pr.status === 403) return { read: true, write: false, code: 403 };
              if (pr.status === 409 || pr.status === 422 || pr.ok) return { read: true, write: true, code: 200 };
              return { read: true, write: false, code: pr.status };
            });
          });
        });
    }
    q('gh-test').onclick = function () {
      var tok = q('gh-token').value.trim();
      if (!tok) { setMsg('gh-msg', 'Paste a token first.', 'bad'); return; }
      setMsg('gh-msg', 'Testing against api.github.com…');
      ghTest(tok).then(function (r) {
        q('gh-token').value = '';
        if (r.read && r.write) {
          lsSet('cb_control_token', tok);
          mark('github', 'read+write verified');
          setMsg('gh-msg', 'PASS: token can read AND write. Saved on this browser only. TAKE is live.', 'ok');
        } else if (r.read) {
          setMsg('gh-msg', 'READ-ONLY TOKEN: it reads the repo but cannot write, so TAKE would fail with 403. Nothing saved. ' + TOKEN_FIX, 'bad');
        } else {
          setMsg('gh-msg', 'FAIL: GitHub returned ' + r.code + '. Nothing saved. ' + TOKEN_FIX, 'bad');
        }
      }).catch(function () {
        q('gh-token').value = '';
        setMsg('gh-msg', 'FAIL: could not reach api.github.com (network?). Nothing saved.', 'bad');
      });
    };
    q('gh-test-saved').onclick = function () {
      var tok = lsGet('cb_control_token');
      if (!tok) { setMsg('gh-msg', 'No token saved on this browser yet — paste one above.', 'bad'); return; }
      setMsg('gh-msg', 'Testing saved token…');
      ghTest(tok).then(function (r) {
        if (r.read && r.write) { mark('github', 'saved token read+write verified'); setMsg('gh-msg', 'PASS: saved token can read AND write. TAKE is live.', 'ok'); }
        else if (r.read) { unmark('github'); setMsg('gh-msg', 'READ-ONLY TOKEN: saved token reads but cannot write — TAKE will fail 403. ' + TOKEN_FIX, 'bad'); }
        else setMsg('gh-msg', 'FAIL: GitHub returned ' + r.code + ' for the saved token. It may be expired/revoked. ' + TOKEN_FIX, 'bad');
      }).catch(function () { setMsg('gh-msg', 'FAIL: could not reach api.github.com (network?).', 'bad'); });
    };

    /* ---- 3. phone alerts ---- */
    q('alert-gen').onclick = function () {
      var existing = lsGet('cb_alert_topic');
      if (existing && !global.confirm('An alert topic already exists. Generate a NEW one? The phone must re-subscribe.')) return;
      var topic = 'cb-alert-' + randHex(16);
      lsSet('cb_alert_topic', topic);
      unmark('alerts');
      q('alert-buzzed').checked = false; q('alert-buzzed').disabled = true;
      var cfg = { severe: true, heartbeat: true, guest: true };
      try {
        var c = JSON.parse(lsGet('cb_alert_cfg') || 'null');
        if (c) cfg = { severe: c.severe !== false, heartbeat: c.heartbeat !== false, guest: c.guest !== false };
      } catch (e) {}
      if (typeof global.__saveControlState === 'function')
        global.__saveControlState({ alertTopic: topic, alerts: cfg }, 'phone alerts (setup)').catch(function () {});
      paint();
      setMsg('alert-msg', 'Topic generated + saved. Subscribe the phone in the ntfy app, then send the test.', 'ok');
    };
    q('alert-test').onclick = function () {
      var topic = lsGet('cb_alert_topic');
      if (!topic) { setMsg('alert-msg', 'Generate an alert topic first.', 'bad'); return; }
      setMsg('alert-msg', 'Sending test alert…');
      var pub;
      if (global.__cbAlerts && typeof global.__cbAlerts.publish === 'function') {
        pub = global.__cbAlerts.publish('test', 'Coast Beacon test alert',
          'If your phone buzzed, phone alerts work. — GulfX TV control room', 3);
      } else {
        pub = fetch(server() + '/', { method: 'POST', headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ topic: topic, title: 'Coast Beacon test alert',
            message: 'If your phone buzzed, phone alerts work. — GulfX TV control room',
            priority: 3, tags: ['satellite'] }) })
          .then(function (r) { return !(r && r.status === 429) && r.ok; })
          .catch(function () { return false; });
      }
      Promise.resolve(pub).then(function (ok) {
        if (ok) {
          q('alert-buzzed').disabled = false;
          setMsg('alert-msg', 'Alert accepted by ntfy. That proves sending — tick “It buzzed” only when the phone actually buzzes.', 'ok');
        } else {
          setMsg('alert-msg', 'FAIL: alert not accepted (rate limit or network). Phone subscription not verified.', 'bad');
        }
      });
    };
    q('alert-buzzed').onchange = function () {
      if (this.checked) { mark('alerts', 'test alert buzzed'); setMsg('alert-msg', 'PASS: phone alerts verified.', 'ok'); }
      else unmark('alerts');
    };

    /* ---- 4. OBS manual ---- */
    q('obs-done').onchange = function () {
      if (this.checked) mark('obs', 'manual confirm'); else unmark('obs');
    };

    /* ---- 5. stream deck ---- */
    q('deck-tab').onclick = function () {
      if (typeof global.tab === 'function') global.tab('deck');
      else setMsg('deck-msg', 'Stream Deck tab not found on this page.');
    };
    q('deck-check').onclick = function () {
      var ds = doc.getElementById('deckstate');
      if (ds && /^Connected:/.test(ds.textContent || '')) {
        mark('deck', ds.textContent.trim());
        setMsg('deck-msg', 'PASS: ' + ds.textContent.trim(), 'ok');
        return;
      }
      if (!global.navigator || !navigator.hid || !navigator.hid.getDevices) {
        setMsg('deck-msg', 'WebHID is not available in this browser (needs Chrome/Edge on desktop), ' +
          'so the deck cannot be detected here. Connect it on the desktop control room and check there.', 'bad');
        return;
      }
      navigator.hid.getDevices().then(function (devices) {
        var decks = (devices || []).filter(function (d) { return d.vendorId === 0x0fd9; }); /* Elgato */
        if (decks.length) {
          mark('deck', decks[0].productName || 'Stream Deck');
          setMsg('deck-msg', 'PASS: detected ' + (decks[0].productName || 'Stream Deck') +
            '. If keys are dark, hit Connect in the Stream Deck tab.', 'ok');
        } else {
          setMsg('deck-msg', 'No Stream Deck detected yet. Plug it in, open the Stream Deck tab, ' +
            'hit “Connect Stream Deck (USB)”, then check again.', 'bad');
        }
      }).catch(function () { setMsg('deck-msg', 'Deck check failed (WebHID error).', 'bad'); });
    };

    /* ---- 6. camera ---- */
    var camStream = null;
    function camStop() {
      if (camStream) { camStream.getTracks().forEach(function (t) { t.stop(); }); camStream = null; }
      var v = q('cam-video'); v.style.display = 'none'; v.srcObject = null;
    }
    q('cam-stop').onclick = function () { camStop(); setMsg('cam-msg', 'Preview stopped.'); };
    q('cam-test').onclick = function () {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setMsg('cam-msg', 'getUserMedia not available (needs HTTPS + a modern browser). Cannot verify here.', 'bad');
        return;
      }
      setMsg('cam-msg', 'Asking for camera permission…');
      navigator.mediaDevices.getUserMedia({ video: true, audio: false }).then(function (stream) {
        camStream = stream;
        var v = q('cam-video');
        v.srcObject = stream; v.style.display = 'block';
        var settled = false;
        function verify() {
          if (settled) return;
          var track = stream.getVideoTracks()[0];
          if (track && track.readyState === 'live' && v.videoWidth > 0) {
            settled = true;
            mark('camera', v.videoWidth + 'x' + v.videoHeight);
            setMsg('cam-msg', 'PASS: camera live at ' + v.videoWidth + '×' + v.videoHeight +
              ' on this device. Stop the preview when done.', 'ok');
          }
        }
        v.onloadedmetadata = function () { v.play().catch(function () {}); verify(); };
        v.onplaying = verify;
        setTimeout(function () {
          if (!settled) setMsg('cam-msg', 'Camera opened but no frames seen yet — check the preview / another app using it.', 'bad');
        }, 5000);
      }).catch(function (e) {
        setMsg('cam-msg', 'FAIL: camera not available (' + (e && e.name ? e.name : 'error') +
          '). Permission denied, no camera, or another app has it.', 'bad');
      });
    };

    /* ---- 7. guest ---- */
    q('guest-link').value = 'https://gulfxtv.github.io/gulfx-ticker/guest.html';
    q('guest-copy').onclick = function () {
      var i = q('guest-link'); i.select();
      if (navigator.clipboard) navigator.clipboard.writeText(i.value).catch(function () {});
      if (typeof global.status === 'function') global.status('Guest link copied: ' + i.value);
    };
    q('guest-tab').onclick = function () {
      if (typeof global.tab === 'function') global.tab('camera');
    };
    q('guest-done').onchange = function () {
      if (this.checked) mark('guest', 'manual confirm'); else unmark('guest');
    };

    q('reset').onclick = function () {
      if (!global.confirm('Clear all setup checkmarks on this browser? Topics/token are NOT deleted.')) return;
      progress = { steps: {} }; saveProgress();
      q('obs-done').checked = false; q('guest-done').checked = false;
      q('alert-buzzed').checked = false; q('alert-buzzed').disabled = true;
      paintAll();
    };

    paint();
    return { refresh: paint };
  }

  function mount(el) {
    if (!el) return null;
    if (el.__cbSetupPanel) return el.__cbSetupPanel;
    var panel = buildPanel(el.ownerDocument || global.document, el);
    el.__cbSetupPanel = panel;
    return panel;
  }

  function start(opts) {
    opts = opts || {};
    if (global.__cbSetup && !opts.force) return global.__cbSetup;
    var doc = global.document;
    if (!doc || !doc.getElementById('dock')) return null;
    var tabs = doc.querySelector('#dock .tabs');
    if (tabs && !doc.querySelector('#dock .tabs [data-tab="setup"]')) {
      var btn = doc.createElement('button');
      btn.dataset.tab = 'setup'; btn.textContent = 'Setup';
      btn.onclick = function () { if (typeof global.tab === 'function') global.tab('setup'); };
      tabs.appendChild(btn);
    }
    var page = doc.getElementById('tab-setup');
    if (!page) {
      page = doc.createElement('div');
      page.className = 'tabpage'; page.id = 'tab-setup';
      doc.getElementById('dock').appendChild(page);
    }
    mount(page);
    var api = { mount: mount, status: status, start: start, refresh: paintAll };
    global.__cbSetup = api;
    return api;
  }

  var api = { mount: mount, status: status, start: start, refresh: paintAll };
  global.CBSetup = api;
  global.CoastBeaconSetup = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global.document) {
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
