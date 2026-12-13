/* =====================================================================
   COAST BEACON CONTROL ROOM — LIVE FACEBOOK COMMENTS  [standalone]
   Luke, Dec 12 2026.

   Load in control.html AFTER the main inline script (any order vs
   the other control-*.js modules; after relay-control.js is fine):
     <script src="control-fbcomments.js"></script>
   Auto-adds a "FB Comments" tab to the dock (existing tab()
   switcher) and a token box in the Settings tab (#tab-settings)
   if present. No dock = mounts into #fbcomments-slot or end of
   <body> (standalone). Or mount manually:
     CoastBeaconFBComments.mount(el, { save: fn(patch,label){} })
     CoastBeaconFBComments.start()          // tab version, returns api

   WHAT IT DOES
   Polls the Facebook Graph API for comments on ONE post / live
   video and puts them in a queue here. One tap on Feature sends
   that comment to the channel overlay. Nothing is auto-featured:
   a human picks every comment that goes on air. No fake/sample
   comments, ever — an empty queue or an error says so plainly.

     GET https://graph.facebook.com/v21.0/{post-or-video-id}/comments
         ?fields=from,message,created_time&limit=25
     Authorization: Bearer <Page access token>   (header, NOT a
     query param, so the token never lands in a URL or a log)
     Interval: 15s while polling is on (Start/Stop buttons).

   TOKEN — READ THIS
   The Page access token is pasted by Luke (Settings tab or this
   tab), stored ONLY in this browser's localStorage
   (cb_fb_page_token). It is never written to control.json, never
   sent anywhere except graph.facebook.com, never logged, and the
   input is cleared after Save (same pattern as the GitHub token
   in Settings). Do not share it with anyone, including Rico.
   It must be a PAGE access token for the Page that owns the post,
   with permission to read that Page's comments. Tokens from the
   Graph API Explorer are short-lived (about 1-2 hours) unless
   exchanged for a long-lived one (~60 days) — when it expires
   Facebook says so and this tab shows that error and stops
   polling instead of hammering. Paste a fresh token and Start
   again. Forget removes it from this browser.

   FEATURED-COMMENT MECHANISM (the existing one, reused as-is)
   Feature writes exactly what the manual-paste panel in
   control-overlays-panel.js writes:
     state.featuredComment = { visible:true, name, message,
       source:'FACEBOOK COMMENT', shownAt:Date.now(), hideSec }
   via window.__saveControlState(patch, label) (control.html's
   savePatch merge — other state keys are never clobbered), or
   opts.save if mounted manually, or writeControl() as a last
   resort. Because relay-control.js wraps writeControl, the
   featuredComment patch also goes out instantly over the relay
   as a statePatch; control.json remains the 30-90s fallback.
   channel-overlays.js renders it and auto-hides after hideSec
   (0 = stays until Hide). The manual-paste box in the GFX tab
   is untouched and keeps working; this tab also carries its own
   manual-paste fallback for when Facebook/token is down.

   LIMITS, plainly
   - Poll, not push: new comments appear within ~15s (+ Facebook's
     own delay). A hidden/background tab may be timer-throttled by
     the browser to ~1 poll/min; keep the control room visible
     during a live show.
   - Latest 25 comments per poll; queue here keeps the newest 100
     seen this session. Very busy posts can outrun that.
   - Facebook may hide a commenter's name (from.name missing) —
     shown as "(name hidden by Facebook)", never invented.
   - Sticker/photo-only comments have no text: listed, but Feature
     is disabled for them (nothing to put on the card).
   - Replies to comments are not fetched (top-level only).
   - Standalone (no __saveControlState/writeControl): queue and
     polling still work, Feature reports demo mode and sends
     nothing to air.
   ===================================================================== */
(function (global) {
  'use strict';

  var GRAPH = 'https://graph.facebook.com/v21.0/';
  var POLL_MS = 15000;
  var LIMIT = 25;
  var QUEUE_CAP = 100;
  var TOKEN_KEY = 'cb_fb_page_token';
  var POST_KEY = 'cb_fb_post_id';
  var HIDE_KEY = 'cb_fb_hide_sec';

  /* ---------- pure helpers (exported for node smoke tests) ---------- */

  /* Accept a raw id ("1234567890", "PAGEID_POSTID") or a pasted
     Facebook URL and pull the id out. Returns '' if nothing sane. */
  function extractId(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    if (/^[0-9]+(_[0-9]+)?$/.test(s)) return s;
    var m =
      s.match(/\/videos\/(?:[^/?#]+\/)?([0-9]{5,})/) ||
      s.match(/\/posts\/([0-9]{5,})/) ||
      s.match(/\/photos\/(?:[^/?#]+\/)?([0-9]{5,})/) ||
      s.match(/[?&](?:story_fbid|fbid|v|id)=([0-9]{5,})/) ||
      s.match(/\/watch\/?\?v=([0-9]{5,})/) ||
      s.match(/([0-9]{5,}_[0-9]{5,})/);
    if (m) return m[1];
    /* last resort: a bare long number anywhere in the paste */
    m = s.match(/([0-9]{8,})/);
    return m ? m[1] : '';
  }

  function buildCommentsUrl(id) {
    /* No token in the URL on purpose — Bearer header only. */
    return GRAPH + encodeURIComponent(id) +
      '/comments?fields=from,message,created_time&limit=' + LIMIT;
  }

  /* Graph error -> plain words + whether polling must stop.
     err = {message,type,code,error_subcode} from the API body. */
  function mapGraphError(err, httpStatus) {
    err = err || {};
    var code = Number(err.code) || 0;
    var sub = Number(err.error_subcode) || 0;
    var raw = String(err.message || '');
    if (code === 190) {
      var why = sub === 463 ? 'it has expired'
        : sub === 460 ? 'the password changed since it was made'
        : sub === 467 ? 'it was invalidated / logged out'
        : 'Facebook rejected it as invalid or expired';
      return { stop: true, kind: 'token',
        text: 'Facebook token problem: ' + why + '. Polling stopped. ' +
          'Paste a fresh Page access token (Settings or top of this tab), Save, then Start again.' };
    }
    if (code === 10 || code === 200 || code === 299) {
      return { stop: true, kind: 'permission',
        text: 'Facebook permission problem: this token is not allowed to read comments on that post/video. ' +
          'It must be a Page access token for the Page that owns it, with comment-reading permission. Polling stopped.' +
          (raw ? ' Facebook said: ' + raw : '') };
    }
    if (code === 100 || code === 33 || httpStatus === 404) {
      return { stop: true, kind: 'notfound',
        text: 'Facebook cannot find that post/video ID (or this token cannot see it). ' +
          'Check the ID is the live video / post ID from the Page that owns the token. Polling stopped.' +
          (raw ? ' Facebook said: ' + raw : '') };
    }
    if (code === 4 || code === 17 || code === 32 || code === 613 || httpStatus === 429) {
      return { stop: false, kind: 'ratelimit',
        text: 'Facebook rate limit hit — backing off, next poll in 15s. ' +
          'If this keeps happening, stop polling for a few minutes.' };
    }
    return { stop: false, kind: 'other',
      text: 'Facebook error' + (httpStatus ? ' (HTTP ' + httpStatus + ')' : '') +
        (code ? ' code ' + code : '') + ': ' + (raw || 'no message from Facebook') +
        ' — will retry on the next 15s poll.' };
  }

  function normalizeComments(json) {
    var data = (json && Array.isArray(json.data)) ? json.data : [];
    return data.map(function (c) {
      c = c || {};
      var t = c.created_time ? Date.parse(c.created_time) : NaN;
      return {
        id: String(c.id || ''),
        name: (c.from && c.from.name) ? String(c.from.name) : '',
        fromId: (c.from && c.from.id) ? String(c.from.id) : '',
        message: String(c.message || ''),
        createdAt: isNaN(t) ? 0 : t
      };
    }).filter(function (c) { return !!c.id; });
  }

  /* The exact patch the manual-paste panel sends. Pure so the
     smoke test can pin the schema. */
  function buildFeaturedPatch(name, message, hideSec, now) {
    return { featuredComment: {
      visible: true,
      name: String(name || '').slice(0, 80),
      message: String(message || '').slice(0, 500),
      source: 'FACEBOOK COMMENT',
      shownAt: Number(now) || Date.now(),
      hideSec: Math.max(0, Number(hideSec) || 0)
    } };
  }

  /* ---------- module ---------- */
  var started = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function lsGet(k) { try { return global.localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { global.localStorage.removeItem(k); } catch (e) {} }

  function mount(container, opts) {
    opts = opts || {};
    var doc = global.document;
    if (!doc || !container) return null;
    var fetchFn = opts.fetch || global.fetch;
    var saveFn = typeof opts.save === 'function' ? opts.save : null;

    var queue = [];            /* newest first */
    var seen = {};             /* comment id -> true */
    var dismissed = {};        /* comment id -> true */
    var featuredId = '';
    var timer = null, inFlight = false, polling = false;
    var lastPollAt = 0, pollCount = 0, firstLoadDone = false;
    var page, statusEl, listEl, tokenStateEls = [];

    function hasWriter() {
      return !!saveFn || typeof global.__saveControlState === 'function' ||
        typeof global.writeControl === 'function';
    }
    function sendPatch(patch, label) {
      if (saveFn) return Promise.resolve(saveFn(patch, label));
      if (typeof global.__saveControlState === 'function')
        return global.__saveControlState(patch, label);
      if (typeof global.writeControl === 'function') {
        return global.writeControl(function (d) {
          d.state = Object.assign({}, d.state, patch);
          d.state.updated = Date.now();
        }, label);
      }
      return Promise.resolve(false);
    }
    function setStatus(m, isErr) {
      if (!statusEl) return;
      statusEl.textContent = m;
      statusEl.style.color = isErr ? '#e03a3a' : '';
    }
    function token() { return lsGet(TOKEN_KEY); }
    /* Dec 13: expiry warning. Saved-at + last-verified timestamps
       are kept (never the token itself in any message). Test also
       asks Graph debug_token — when Facebook answers, the real
       expires_at is stored and counted down; when it won't (it
       often wants an app token), age-based warnings apply:
       Explorer tokens die in ~1-2h, long-lived in ~60 days. */
    var TOKEN_META_KEY = 'cb_fb_page_token_meta';
    function tokenMeta() {
      try { return JSON.parse(lsGet(TOKEN_META_KEY) || '{}') || {}; }
      catch (e) { return {}; }
    }
    function saveTokenMeta(m) { lsSet(TOKEN_META_KEY, JSON.stringify(m)); }
    function tokenExpiryText() {
      var m = tokenMeta(), now = Date.now();
      if (m.expiresAt) {
        var left = m.expiresAt - now;
        if (left <= 0) return '⚠ Facebook says this token EXPIRED ' +
          new Date(m.expiresAt).toLocaleString() + ' — paste a fresh Page token.';
        var d = Math.floor(left / 86400000), h = Math.floor(left / 3600000);
        return (left < 7 * 86400000 ? '⚠ ' : '') + 'Token expires ' +
          new Date(m.expiresAt).toLocaleString() + ' (' +
          (d >= 1 ? d + 'd' : h + 'h') + ' left)' +
          (left < 86400000 ? ' — replace it TODAY.' : '.');
      }
      if (m.savedAt) {
        var ageH = (now - m.savedAt) / 3600000;
        var base = 'Token saved ' + new Date(m.savedAt).toLocaleString() +
          (m.verifiedAt ? ', last verified ' + new Date(m.verifiedAt).toLocaleString() : '') + '. ';
        if (ageH > 55 * 24) return '⚠ ' + base +
          'Over 55 days old — even a long-lived (~60d) token is about to die. Replace it now.';
        if (ageH > 2 && !m.verifiedAt) return '⚠ ' + base +
          'If this came from Graph API Explorer it likely expired after ~1-2h — hit Test token.';
        if (ageH > 24 * 7) return base +
          'Age unknown to Facebook here — hit Test token to check expiry before a show.';
        return base + 'Hit Test token to check its expiry with Facebook.';
      }
      return 'Expiry unknown — hit Test token to check it with Facebook.';
    }

    /* ----- token box (used in this tab AND injected in Settings) ----- */
    function refreshTokenUI() {
      var has = !!token();
      tokenStateEls.forEach(function (el) {
        el.textContent = has
          ? 'Page token saved on this browser only. It is never put in control.json or shared. ' +
            tokenExpiryText()
          : 'No Page token saved yet — polling cannot start without one.';
        el.style.color = has && tokenExpiryText().indexOf('⚠') === 0 ? '#e03a3a' : '';
      });
    }
    function buildTokenBox(idPrefix, heading) {
      var box = doc.createElement('div');
      box.innerHTML =
        (heading ? '<h3>' + esc(heading) + '</h3>' : '') +
        '<p class="note">Paste a <b>Facebook Page access token</b> for the Page that owns the live video/post. ' +
        'Stored <b>only in this browser</b> — never in the page, repo, or control.json. ' +
        'Do not share it with anyone, including Rico. Explorer tokens expire in ~1-2 hours unless made long-lived; ' +
        'when it expires this tab will say so plainly.</p>' +
        '<label>Page access token</label>' +
        '<input id="' + idPrefix + '-token" type="password" autocomplete="off" placeholder="EAAB...">' +
        '<div class="row" style="margin-top:12px;flex-wrap:wrap;display:flex;gap:10px">' +
        '<button class="big" id="' + idPrefix + '-save">Save token</button>' +
        '<button id="' + idPrefix + '-test">Test token</button>' +
        '<button id="' + idPrefix + '-forget">Forget token</button></div>' +
        '<p class="note" id="' + idPrefix + '-state" style="margin-top:8px"></p>' +
        '<p class="note" id="' + idPrefix + '-msg" style="margin-top:4px"></p>';
      var stateEl = box.querySelector('#' + idPrefix + '-state');
      var msgEl = box.querySelector('#' + idPrefix + '-msg');
      tokenStateEls.push(stateEl);
      /* actions report here AND on the tab status line, so the
         Settings copy is not talking to a hidden tab */
      function say(m, isErr) {
        if (msgEl) { msgEl.textContent = m; msgEl.style.color = isErr ? '#e03a3a' : ''; }
        setStatus(m, isErr);
      }
      box.__say = say;
      box.querySelector('#' + idPrefix + '-save').onclick = function () {
        var inp = box.querySelector('#' + idPrefix + '-token');
        var t = inp.value.trim();
        if (!t) { say('Paste a Page token first.', true); return; }
        lsSet(TOKEN_KEY, t);
        saveTokenMeta({ savedAt: Date.now() });
        inp.value = '';
        refreshTokenUI();
        say('Page token saved in this browser only. Hit Test token to see which Page it belongs to.');
      };
      box.querySelector('#' + idPrefix + '-forget').onclick = function () {
        lsDel(TOKEN_KEY);
        lsDel(TOKEN_META_KEY);
        refreshTokenUI();
        say('Page token forgotten on this browser. Polling needs a token to run.');
        if (polling) stopPolling('Polling stopped: token forgotten.');
      };
      box.querySelector('#' + idPrefix + '-test').onclick = function () { testToken(say); };
      return box;
    }
    function graphGet(url) {
      var ctrl = null, to = null;
      var init = { headers: { 'Authorization': 'Bearer ' + token() }, cache: 'no-store' };
      if (typeof global.AbortController === 'function') {
        ctrl = new global.AbortController();
        init.signal = ctrl.signal;
        to = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 10000);
      }
      return fetchFn(url, init).then(function (r) {
        if (to) clearTimeout(to);
        return r.json().catch(function () { return {}; }).then(function (j) {
          return { status: r.status, ok: r.ok, json: j };
        });
      }, function (e) { if (to) clearTimeout(to); throw e; });
    }
    function testToken(say) {
      say = say || setStatus;
      if (!token()) { say('No Page token saved. Paste one and Save first.', true); return; }
      say('Testing token with Facebook…');
      graphGet(GRAPH + 'me?fields=id,name').then(function (res) {
        if (res.json && res.json.error) {
          var m = mapGraphError(res.json.error, res.status);
          say(m.text, true); return;
        }
        if (res.json && res.json.id) {
          var m = tokenMeta(); m.verifiedAt = Date.now(); saveTokenMeta(m);
          say('Token works. It belongs to: ' + (res.json.name || '(unnamed)') +
            ' (id ' + res.json.id + '). Comments must be on a post/video owned by that Page. ' +
            'Checking expiry…');
          /* debug_token with the token itself as Bearer + input_token:
             Facebook sometimes answers, sometimes demands an app
             token — either way the token value is never printed. */
          graphGet(GRAPH + 'debug_token?input_token=' +
              encodeURIComponent(token())).then(function (r2) {
            var d = r2.json && r2.json.data;
            if (d && (d.expires_at || d.data_access_expires_at)) {
              var mm = tokenMeta();
              var exp = (d.expires_at || d.data_access_expires_at) * 1000;
              mm.expiresAt = exp > 0 ? exp : null; /* 0 = never (some Page tokens) */
              if (!exp) mm.neverExpires = true;
              saveTokenMeta(mm); refreshTokenUI();
              say('Token works. ' + (exp
                ? tokenExpiryText()
                : 'Facebook reports no expiry for this token.'));
            } else {
              refreshTokenUI();
              say('Token works. Facebook would not report its expiry here — ' +
                tokenExpiryText());
            }
          }).catch(function () { refreshTokenUI(); });
        } else {
          say('Facebook answered but with no Page info (HTTP ' + res.status + '). Token may not be a Page token.', true);
        }
      }).catch(function () {
        say('Could not reach graph.facebook.com (network down, or browser blocked it). Token not tested.', true);
      });
    }

    /* ----- polling ----- */
    function currentPostId() {
      var inp = page.querySelector('#cbfb-postid');
      return extractId(inp ? inp.value : '');
    }
    function pollOnce() {
      if (inFlight) return Promise.resolve(false);
      var id = currentPostId();
      if (!token()) { setStatus('No Page token saved — paste one above and Save. Nothing polled.', true); stopPolling(); return Promise.resolve(false); }
      if (!id) { setStatus('Enter the post / live video ID first (or paste its Facebook URL). Nothing polled.', true); stopPolling(); return Promise.resolve(false); }
      inFlight = true;
      return graphGet(buildCommentsUrl(id)).then(function (res) {
        inFlight = false;
        lastPollAt = Date.now(); pollCount++;
        if (res.json && res.json.error) {
          var m = mapGraphError(res.json.error, res.status);
          setStatus(m.text, true);
          if (m.stop) stopPolling();
          render();
          return false;
        }
        if (!res.ok) {
          var m2 = mapGraphError({}, res.status);
          setStatus(m2.text, true);
          if (m2.stop) stopPolling();
          render();
          return false;
        }
        var fresh = normalizeComments(res.json);
        var newCount = 0;
        fresh.forEach(function (c) {
          if (!seen[c.id]) {
            seen[c.id] = true;
            c.isNew = firstLoadDone;
            if (firstLoadDone) newCount++;
            queue.push(c);
          }
        });
        firstLoadDone = true;
        queue.sort(function (a, b) { return b.createdAt - a.createdAt; });
        if (queue.length > QUEUE_CAP) queue = queue.slice(0, QUEUE_CAP);
        setStatus('Polling every 15s. Last poll ' + new Date(lastPollAt).toLocaleTimeString() +
          ' — ' + fresh.length + ' comment(s) from Facebook' +
          (newCount ? ', ' + newCount + ' new' : '') + '. Queue: ' + queue.length + '.');
        render();
        return true;
      }).catch(function () {
        inFlight = false;
        setStatus('Could not reach graph.facebook.com (network down or request timed out). ' +
          'Queue below is whatever was last fetched — nothing invented. Retrying in 15s.', true);
        render();
        return false;
      });
    }
    function startPolling() {
      if (polling) return;
      if (!token()) { setStatus('No Page token saved — paste one above and Save, then Start.', true); return; }
      var id = currentPostId();
      if (!id) { setStatus('Enter the post / live video ID first (or paste its Facebook URL), then Start.', true); return; }
      lsSet(POST_KEY, id);
      polling = true;
      updatePollButtons();
      setStatus('Polling Facebook comments for ' + id + ' every 15s…');
      pollOnce();
      timer = setInterval(pollOnce, POLL_MS);
    }
    function stopPolling(msg) {
      polling = false;
      if (timer) { clearInterval(timer); timer = null; }
      updatePollButtons();
      if (msg) setStatus(msg);
    }
    function updatePollButtons() {
      var s = page.querySelector('#cbfb-start'), p = page.querySelector('#cbfb-stop');
      if (s) s.disabled = polling;
      if (p) p.disabled = !polling;
      var dot = page.querySelector('#cbfb-pollstate');
      if (dot) dot.textContent = polling ? '● POLLING (15s)' : '○ not polling';
      if (dot) dot.style.color = polling ? '#2fae57' : 'var(--dim,#93a5ba)';
    }

    /* ----- feature / hide ----- */
    function hideSec() {
      var sel = page.querySelector('#cbfb-hidesec');
      return sel ? Math.max(0, Number(sel.value) || 0) : 20;
    }
    function feature(name, message, commentId) {
      if (!name && !message) { setStatus('Nothing to feature — name and comment are both empty.', true); return; }
      if (!hasWriter()) {
        setStatus('Demo mode: no control-room writer on this page, so nothing was sent to air. ' +
          'Inside control.html Feature writes state.featuredComment for real.', true);
        return;
      }
      var patch = buildFeaturedPatch(name, message, hideSec(), Date.now());
      featuredId = commentId || '';
      sendPatch(patch, 'facebook comment featured: ' + (name || 'viewer')).then(function (ok) {
        setStatus(ok === false
          ? 'Feature send failed — check the relay connection. Comment NOT on air.'
          : 'Featured on air: ' + (name || '(no name)') +
            (hideSec() ? ' (auto-hides in ' + hideSec() + 's)' : ' (stays until Hide)') +
            '. Lands in about 1–2 seconds via relay.');
        render();
      }).catch(function (e) {
        setStatus('Feature send failed: ' + (e && e.message ? e.message : e), true);
      });
    }
    function hideFeatured() {
      if (!hasWriter()) { setStatus('Demo mode: nothing to hide — nothing was sent.', true); return; }
      featuredId = '';
      sendPatch({ featuredComment: { visible: false } }, 'featured comment off').then(function () {
        setStatus('Featured comment hidden.');
        render();
      });
    }

    /* ----- queue UI ----- */
    function ago(ts) {
      if (!ts) return '';
      var s = Math.max(0, Math.round((Date.now() - ts) / 1000));
      if (s < 60) return s + 's ago';
      if (s < 3600) return Math.round(s / 60) + 'm ago';
      return new Date(ts).toLocaleTimeString();
    }
    function render() {
      if (!listEl) return;
      var visible = queue.filter(function (c) { return !dismissed[c.id]; });
      if (!visible.length) {
        listEl.innerHTML = '<p class="note">' + (pollCount
          ? 'No comments yet from Facebook for this post/video. This fills in as people comment — nothing here is made up.'
          : 'Queue is empty. Save a Page token, enter the post/video ID, and hit Start polling.') + '</p>';
        return;
      }
      listEl.innerHTML = visible.map(function (c) {
        var hasText = !!c.message.trim();
        return '<div style="display:flex;gap:12px;align-items:center;padding:12px 4px;border-bottom:1px solid var(--edge,#24344a)">' +
          '<div style="flex:1;min-width:0"><b>' + esc(c.name || '(name hidden by Facebook)') + '</b> ' +
          (c.isNew ? '<span style="color:#2fae57;font-size:12px;font-weight:800;letter-spacing:1px">NEW</span> ' : '') +
          (featuredId === c.id ? '<span style="color:#f5b921;font-size:12px;font-weight:800;letter-spacing:1px">ON AIR</span> ' : '') +
          '<span style="color:var(--dim,#93a5ba);font-size:12px">' + esc(ago(c.createdAt)) + '</span>' +
          '<div style="color:var(--dim,#93a5ba)">' +
          (hasText ? esc(c.message) : '<i>(no text — sticker/photo comment, cannot feature)</i>') +
          '</div></div>' +
          '<div style="display:flex;gap:8px;flex:none">' +
          '<button class="big" data-act="feature" data-id="' + esc(c.id) + '"' + (hasText ? '' : ' disabled') + '>Feature</button>' +
          '<button data-act="dismiss" data-id="' + esc(c.id) + '">Dismiss</button>' +
          '</div></div>';
      }).join('');
      listEl.querySelectorAll('button[data-act]').forEach(function (b) {
        b.onclick = function () {
          var c = null;
          queue.forEach(function (x) { if (x.id === b.dataset.id) c = x; });
          if (!c) return;
          if (b.dataset.act === 'feature') { c.isNew = false; feature(c.name, c.message, c.id); }
          else { dismissed[c.id] = true; render(); }
        };
      });
    }

    /* ----- build ----- */
    page = doc.createElement('div');
    if (opts.asTabPage) { page.className = 'tabpage'; page.id = 'tab-fbcomments'; }
    page.innerHTML =
      '<h3>Live Facebook comments</h3>' +
      (hasWriter() ? '' :
        '<p class="note" style="border:1px solid var(--acc,#f5b921);border-radius:8px;padding:10px 12px;margin-bottom:12px">' +
        '<b>Demo mode:</b> no control-room writer on this page — polling works, but Feature sends nothing to air. ' +
        'Inside control.html this same tab features comments for real.</p>') +
      '<p class="note">Pulls real comments from one Facebook post / live video every 15 seconds. ' +
      'Nothing goes on air until you tap <b>Feature</b> on a comment.</p>' +
      '<div id="cbfb-tokenbox"></div>' +
      '<h3>Post / live video</h3>' +
      '<label>Post or live video ID (or paste its Facebook URL)</label>' +
      '<input id="cbfb-postid" autocomplete="off" placeholder="e.g. 1234567890123456 or https://www.facebook.com/.../videos/...">' +
      '<div class="row" style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap;align-items:center">' +
      '<button class="big" id="cbfb-start" style="flex:1">Start polling (15s)</button>' +
      '<button id="cbfb-stop" disabled>Stop</button>' +
      '<button id="cbfb-pollnow">Poll now</button>' +
      '<span id="cbfb-pollstate" style="font-weight:800">○ not polling</span></div>' +
      '<div class="row" style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap;align-items:center">' +
      '<label style="margin:0">Featured auto-hide</label>' +
      '<select id="cbfb-hidesec" style="width:auto">' +
      '<option value="10">10s</option><option value="20" selected>20s</option>' +
      '<option value="30">30s</option><option value="45">45s</option>' +
      '<option value="0">Stay until Hide</option></select>' +
      '<button id="cbfb-hide">Hide featured comment</button>' +
      '<button id="cbfb-clear">Clear queue</button></div>' +
      '<p class="note" id="cbfb-status" style="margin-top:10px"></p>' +
      '<h3>Comment queue (newest first)</h3><div id="cbfb-list"></div>' +
      '<h3>Manual paste fallback</h3>' +
      '<p class="note">Facebook or token down? Paste a comment by hand — same on-air card. ' +
      'The manual box in the GFX tab also still works exactly as before.</p>' +
      '<label>Name</label><input id="cbfb-mname" maxlength="80" placeholder="Viewer name">' +
      '<label>Comment</label><textarea id="cbfb-mmsg" rows="2" maxlength="500" placeholder="Paste the comment here"></textarea>' +
      '<div class="row" style="display:flex;gap:10px;margin-top:12px">' +
      '<button class="big" id="cbfb-mfeature" style="flex:1">Feature pasted comment</button></div>';

    page.querySelector('#cbfb-tokenbox').appendChild(buildTokenBox('cbfb', 'Facebook Page token'));
    statusEl = page.querySelector('#cbfb-status');
    listEl = page.querySelector('#cbfb-list');

    var savedPost = lsGet(POST_KEY);
    if (savedPost) page.querySelector('#cbfb-postid').value = savedPost;
    var savedHide = lsGet(HIDE_KEY);
    if (savedHide !== '') page.querySelector('#cbfb-hidesec').value = savedHide;
    page.querySelector('#cbfb-hidesec').onchange = function () { lsSet(HIDE_KEY, this.value); };
    page.querySelector('#cbfb-start').onclick = startPolling;
    page.querySelector('#cbfb-stop').onclick = function () { stopPolling('Polling stopped. Queue kept as-is.'); };
    page.querySelector('#cbfb-pollnow').onclick = function () {
      if (!polling) { startPolling(); } else { pollOnce(); }
    };
    page.querySelector('#cbfb-hide').onclick = hideFeatured;
    page.querySelector('#cbfb-clear').onclick = function () {
      queue = []; seen = {}; dismissed = {}; featuredId = ''; firstLoadDone = false;
      setStatus('Queue cleared. Next poll refills from Facebook (latest 25).');
      render();
    };
    page.querySelector('#cbfb-mfeature').onclick = function () {
      feature(page.querySelector('#cbfb-mname').value.trim(),
              page.querySelector('#cbfb-mmsg').value.trim(), '');
    };

    container.appendChild(page);
    refreshTokenUI();
    updatePollButtons();
    render();
    if (!token()) setStatus('No Page token saved yet. Paste one above, Save, Test, then enter the post/video ID and Start.');
    else if (savedPost) setStatus('Page token saved. Post/video ' + savedPost + ' remembered — hit Start polling when live.');
    else setStatus('Page token saved. Enter the post/live video ID and hit Start polling when live.');

    var api = {
      root: page,
      startPolling: startPolling,
      stopPolling: function () { stopPolling('Polling stopped.'); },
      pollOnce: pollOnce,
      feature: feature,
      hideFeatured: hideFeatured,
      queue: function () { return queue.slice(); },
      buildTokenBox: buildTokenBox,
      refreshTokenUI: refreshTokenUI,
      state: function () {
        return { polling: polling, pollCount: pollCount, lastPollAt: lastPollAt,
                 queued: queue.length, tokenSaved: !!token(),
                 postId: currentPostId(), featuredId: featuredId };
      }
    };
    return api;
  }

  /* Tab version: dock tab + Settings token box, like the other modules. */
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
      var pageEl = holder.firstChild;
      dock.appendChild(pageEl);
      var btn = doc.createElement('button');
      btn.textContent = 'FB Comments'; btn.dataset.tab = 'fbcomments';
      btn.onclick = function () { if (typeof global.tab === 'function') global.tab('fbcomments'); };
      tabs.appendChild(btn);
      /* Settings-style token setup lives in Settings too. */
      var settings = doc.getElementById('tab-settings');
      if (settings && !doc.getElementById('cbfb-settings-token')) {
        var wrap = doc.createElement('div');
        wrap.id = 'cbfb-settings-token';
        wrap.innerHTML = '<h3>Facebook comments (Page token)</h3>' +
          '<p class="note">Used by the FB Comments tab to pull live comments. ' +
          'Same token box as that tab — save it in either place.</p>';
        if (api && api.buildTokenBox) wrap.appendChild(api.buildTokenBox('cbfbset', null));
        settings.appendChild(wrap);
        if (api && api.refreshTokenUI) api.refreshTokenUI();
      }
    } else {
      var slot = opts.container || doc.getElementById('fbcomments-slot') || doc.body;
      api = mount(slot, opts);
      if (api && api.root && !opts.container) { api.root.classList.add('on'); api.root.style.display = 'block'; }
    }
    started = api;
    global.__fbComments = api;
    return api;
  }

  var exportsObj = {
    version: 1,
    start: start,
    mount: mount,
    extractId: extractId,
    buildCommentsUrl: buildCommentsUrl,
    mapGraphError: mapGraphError,
    normalizeComments: normalizeComments,
    buildFeaturedPatch: buildFeaturedPatch,
    POLL_MS: POLL_MS, LIMIT: LIMIT
  };
  global.CoastBeaconFBComments = exportsObj;
  if (typeof module !== 'undefined' && module.exports) module.exports = exportsObj;
  if (global.document) {
    if (!start() && global.document.readyState === 'loading')
      global.document.addEventListener('DOMContentLoaded', function () { start(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
