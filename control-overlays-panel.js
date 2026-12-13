/* Coast Beacon — control-room overlays panel (Luke, Dec 12, 2026).
   Host integration (control.html):
     <script src="control-overlays-panel.js"></script>
     CoastBeaconOverlaysPanel.mount(containerEl, {
       save: function(patch){ ...merge patch into control.json state,
                              stamp state.updated, write... },
       getState: function(){ return currentState; }   // optional prefill
     });
   Every control calls save(patch) with a partial state object using the
   exact schema in overlays-notes.md. This module never writes anywhere
   itself. Stream Deck: STREAM_DECK_ACTIONS below + panel.handleAction(id)
   (host maps deck buttons / hotkeys to those ids). */
(function () {
  'use strict';

  var SPONSORS = [
    ['greenowl', 'Green Owl'], ['sound228', 'The Sound 228'],
    ['burgerbar', 'The Burger Bar'], ['shirtshack', 'Shirt Shack'],
    ['gulfx', 'GulfX TV (house)']
  ];

  var STREAM_DECK_ACTIONS = [
    { id: 'scoreboard.toggle',    label: 'Scorebug On/Off' },
    { id: 'scoreboard.home+1',    label: 'Home Score +1' },
    { id: 'scoreboard.home-1',    label: 'Home Score −1' },
    { id: 'scoreboard.away+1',    label: 'Away Score +1' },
    { id: 'scoreboard.away-1',    label: 'Away Score −1' },
    { id: 'scoreboard.clock',     label: 'Game Clock Start/Pause' },
    { id: 'wxalert.fire',         label: 'Fire Weather Takeover' },
    { id: 'wxalert.clear',        label: 'Clear Weather Takeover' },
    { id: 'countdown.start5',     label: 'Countdown 5:00 Start' },
    { id: 'countdown.pause',      label: 'Countdown Pause/Resume' },
    { id: 'countdown.hide',       label: 'Countdown Hide' },
    { id: 'comment.show',         label: 'Show Featured Comment' },
    { id: 'comment.hide',         label: 'Hide Featured Comment' },
    { id: 'sponsor.next',         label: 'Sponsor: Next Up' },
    { id: 'sponsor.greenowl',     label: 'Sponsor Card: Green Owl' },
    { id: 'sponsor.sound228',     label: 'Sponsor Card: The Sound 228' },
    { id: 'sponsor.burgerbar',    label: 'Sponsor Card: The Burger Bar' },
    { id: 'sponsor.shirtshack',   label: 'Sponsor Card: Shirt Shack' },
    { id: 'sponsor.gulfx',        label: 'Sponsor Card: GulfX TV' },
    { id: 'sponsor.hide',         label: 'Sponsor Card Hide' },
    { id: 'overlays.alloff',      label: 'ALL Overlays Off' }
  ];

  var CSS = [
    '.cbovp{font-family:"Segoe UI",Arial,sans-serif;color:#e8eaed;font-size:14px}',
    '.cbovp section{background:#262a31;border:1px solid #14161a;border-radius:4px;margin:0 0 8px;overflow:hidden}',
    '.cbovp h3{background:#2b3038;font-size:12px;letter-spacing:1px;text-transform:uppercase;',
    ' color:#f5b921;padding:8px 10px;margin:0}',
    '.cbovp .cbovp-body{padding:9px 10px}',
    '.cbovp label{color:#9aa3ad;font-size:12px;display:block;margin:8px 0 3px;',
    ' text-transform:uppercase;letter-spacing:.5px}',
    '.cbovp input,.cbovp select,.cbovp textarea{background:#171a1f;color:#e8eaed;',
    ' border:1px solid #4a515a;border-radius:4px;padding:7px;font-size:14px;width:100%;box-sizing:border-box}',
    '.cbovp input[type=color]{height:36px;padding:2px}',
    '.cbovp .cbovp-row{display:flex;gap:6px;align-items:end}',
    '.cbovp .cbovp-row>*{flex:1;min-width:0}',
    '.cbovp .cbovp-btns{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}',
    '.cbovp button{background:#3a4048;color:#e8eaed;border:1px solid #4a515a;border-radius:4px;',
    ' padding:8px 11px;font-size:13px;cursor:pointer;flex:1;white-space:nowrap}',
    '.cbovp button:hover{background:#454d57}',
    '.cbovp button.cbovp-go{background:#f5b921;color:#111;font-weight:800;border-color:#f5b921}',
    '.cbovp button.cbovp-danger{background:#7a1414;border-color:#a33;color:#fff;font-weight:700}',
    '.cbovp .cbovp-note{color:#9aa3ad;font-size:12px;line-height:1.45;margin-top:8px}',
    '.cbovp .cbovp-status{color:#7ee787;font-size:12px;min-height:16px;margin-top:6px}'
  ].join('\n');

  function mount(container, opts) {
    opts = opts || {};
    var save = typeof opts.save === 'function' ? opts.save : function () {};
    var cur = (typeof opts.getState === 'function' && opts.getState()) || {};
    /* local mirror of what we last sent, so +/- and pause math work
       without waiting on a control.json round-trip */
    var mirror = {
      scoreboard: Object.assign({ visible: false, homeName: 'HOME', awayName: 'AWAY',
        homeScore: 0, awayScore: 0, period: '1ST', homeColor: '#f5b921',
        awayColor: '#38bdf8', clockRunning: false, clockBaseSec: 720,
        clockStartedAt: 0, clockDirection: 'down' }, cur.scoreboard || {}),
      countdown: Object.assign({ visible: false, mode: 'overlay',
        message: 'STARTING SOON', endMessage: 'WE ARE LIVE', targetAt: 0,
        paused: false, pausedRemainingSec: 0, endHoldSec: 0 }, cur.countdown || {})
    };

    if (!document.getElementById('cbovp-style')) {
      var st = document.createElement('style');
      st.id = 'cbovp-style'; st.textContent = CSS;
      document.head.appendChild(st);
    }
    container.innerHTML = '';
    var root = document.createElement('div');
    root.className = 'cbovp';
    container.appendChild(root);

    function send(patch, label) {
      patch.updated = Date.now();
      save(patch);
      statusEl.textContent = 'Sent: ' + label + ' — on air in about 1–2 seconds via relay.';
    }
    var statusEl = document.createElement('div');
    statusEl.className = 'cbovp-status';

    function section(title) {
      var s = document.createElement('section');
      var h = document.createElement('h3'); h.textContent = title; s.appendChild(h);
      var b = document.createElement('div'); b.className = 'cbovp-body'; s.appendChild(b);
      root.appendChild(s);
      return b;
    }
    function field(parent, label, input) {
      var l = document.createElement('label'); l.textContent = label;
      parent.appendChild(l); parent.appendChild(input);
      return input;
    }
    function inp(type, val) {
      var i = document.createElement('input'); i.type = type;
      if (val != null) i.value = val;
      return i;
    }
    function row(parent) {
      var r = document.createElement('div'); r.className = 'cbovp-row';
      parent.appendChild(r); return r;
    }
    function cell(parent) {
      var c = document.createElement('div'); parent.appendChild(c); return c;
    }
    function btns(parent) {
      var r = document.createElement('div'); r.className = 'cbovp-btns';
      parent.appendChild(r); return r;
    }
    function btn(parent, label, cls, fn) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = label;
      if (cls) b.className = cls;
      b.addEventListener('click', fn);
      parent.appendChild(b);
      return b;
    }
    function note(parent, text) {
      var n = document.createElement('p'); n.className = 'cbovp-note';
      n.textContent = text; parent.appendChild(n);
    }
    function parseClock(v) { /* "12:00" or "90" -> seconds */
      var p = String(v || '').trim().split(':').map(Number);
      if (p.some(isNaN)) return 0;
      return p.reduce(function (a, n) { return a * 60 + n; }, 0);
    }
    function fmtClock(sec) {
      sec = Math.max(0, Math.round(sec));
      return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2);
    }

    /* ---------- 1. Scoreboard ---------- */
    var sbBody = section('Scoreboard Scorebug');
    var r1 = row(sbBody);
    var awayName = field(cell(r1), 'Away team', inp('text', mirror.scoreboard.awayName));
    var homeName = field(cell(r1), 'Home team', inp('text', mirror.scoreboard.homeName));
    var r2 = row(sbBody);
    var awayScore = field(cell(r2), 'Away score', inp('number', mirror.scoreboard.awayScore));
    var homeScore = field(cell(r2), 'Home score', inp('number', mirror.scoreboard.homeScore));
    var period = field(cell(r2), 'Period', inp('text', mirror.scoreboard.period));
    var r3 = row(sbBody);
    var awayColor = field(cell(r3), 'Away color', inp('color', mirror.scoreboard.awayColor));
    var homeColor = field(cell(r3), 'Home color', inp('color', mirror.scoreboard.homeColor));
    var clockIn = field(cell(r3), 'Game clock (mm:ss)', inp('text', fmtClock(mirror.scoreboard.clockBaseSec)));
    var dirSel = document.createElement('select');
    dirSel.innerHTML = '<option value="down">Counts down</option><option value="up">Counts up</option>';
    dirSel.value = mirror.scoreboard.clockDirection;
    field(sbBody, 'Clock direction', dirSel);

    function clockNow() {
      var s = mirror.scoreboard;
      if (!s.clockRunning || !s.clockStartedAt) return s.clockBaseSec;
      var e = (Date.now() - s.clockStartedAt) / 1000;
      return Math.max(0, s.clockDirection === 'up' ? s.clockBaseSec + e : s.clockBaseSec - e);
    }
    function sendScore(extra, label) {
      Object.assign(mirror.scoreboard, {
        homeName: homeName.value.trim() || 'HOME', awayName: awayName.value.trim() || 'AWAY',
        homeScore: Number(homeScore.value) || 0, awayScore: Number(awayScore.value) || 0,
        period: period.value.trim(), homeColor: homeColor.value, awayColor: awayColor.value,
        clockDirection: dirSel.value
      }, extra || {});
      homeScore.value = mirror.scoreboard.homeScore;
      awayScore.value = mirror.scoreboard.awayScore;
      send({ scoreboard: Object.assign({}, mirror.scoreboard) }, label);
    }
    var sbBtns = btns(sbBody);
    btn(sbBtns, 'Show / Update', 'cbovp-go', function () { sendScore({ visible: true }, 'scorebug on'); });
    btn(sbBtns, 'Hide', '', function () { sendScore({ visible: false }, 'scorebug off'); });
    var sbBtns2 = btns(sbBody);
    btn(sbBtns2, 'Away +1', '', function () { awayScore.value = (Number(awayScore.value) || 0) + 1; sendScore({ visible: true }, 'away +1'); });
    btn(sbBtns2, 'Home +1', '', function () { homeScore.value = (Number(homeScore.value) || 0) + 1; sendScore({ visible: true }, 'home +1'); });
    btn(sbBtns2, '▶ Clock', '', function () {
      sendScore({ visible: true, clockRunning: true,
        clockBaseSec: parseClock(clockIn.value), clockStartedAt: Date.now() }, 'clock running');
    });
    btn(sbBtns2, '❚❚ Clock', '', function () {
      var c = clockNow(); clockIn.value = fmtClock(c);
      sendScore({ clockRunning: false, clockBaseSec: c, clockStartedAt: 0 }, 'clock paused at ' + fmtClock(c));
    });
    note(sbBody, 'Clock syncs to every viewer from the start timestamp — set mm:ss, hit ▶, pause freezes it everywhere.');

    /* ---------- 2. Weather alert takeover ---------- */
    var waBody = section('Weather Alert Takeover');
    var waHead = field(waBody, 'Headline', inp('text', 'SEVERE THUNDERSTORM WARNING'));
    var waText = document.createElement('textarea'); waText.rows = 3;
    waText.value = 'A severe thunderstorm is moving across the Coast. Stay indoors, away from windows.';
    field(waBody, 'Alert text', waText);
    var waCrawl = field(waBody, 'Bottom crawl (blank = headline)', inp('text', ''));
    var r4 = row(waBody);
    var waSev = document.createElement('select');
    waSev.innerHTML = '<option value="warning">Warning (red)</option>' +
      '<option value="watch">Watch (gold)</option><option value="advisory">Advisory (navy)</option>';
    field(cell(r4), 'Severity', waSev);
    var waMin = field(cell(r4), 'Auto-expire (minutes)', inp('number', 10));
    var waBtns = btns(waBody);
    function fireAlert() {
      var mins = Math.max(1, Number(waMin.value) || 10);
      send({ wxAlert: { visible: true, headline: waHead.value.trim(),
        text: waText.value.trim(), crawl: waCrawl.value.trim(),
        severity: waSev.value, shownAt: Date.now(),
        expiresAt: Date.now() + mins * 60000 } }, 'weather takeover (' + mins + ' min)');
    }
    btn(waBtns, '⚠ Fire Takeover', 'cbovp-danger', fireAlert);
    btn(waBtns, 'Clear', '', function () {
      send({ wxAlert: { visible: false } }, 'weather takeover cleared');
    });
    note(waBody, 'Manual Storm Viper takeover. It sits BELOW the real NWS warning break-in — a live warning always wins. Auto-expires on its own.');

    /* ---------- 3. Countdown ---------- */
    var cdBody = section('Countdown');
    var cdMsg = field(cdBody, 'Message', inp('text', mirror.countdown.message));
    var cdEnd = field(cdBody, 'End slate message', inp('text', mirror.countdown.endMessage));
    var r5 = row(cdBody);
    var cdDur = field(cell(r5), 'Length (mm:ss)', inp('text', '5:00'));
    var cdMode = document.createElement('select');
    cdMode.innerHTML = '<option value="overlay">Overlay pill</option><option value="full">Full-screen</option>';
    cdMode.value = mirror.countdown.mode;
    field(cell(r5), 'Mode', cdMode);
    function sendCount(extra, label) {
      Object.assign(mirror.countdown, { message: cdMsg.value.trim() || 'STARTING SOON',
        endMessage: cdEnd.value.trim() || 'WE ARE LIVE', mode: cdMode.value }, extra || {});
      send({ countdown: Object.assign({}, mirror.countdown) }, label);
    }
    function startCount(sec) {
      sendCount({ visible: true, paused: false, pausedRemainingSec: 0,
        targetAt: Date.now() + sec * 1000 }, 'countdown ' + fmtClock(sec));
    }
    var cdBtns = btns(cdBody);
    btn(cdBtns, '▶ Start', 'cbovp-go', function () { startCount(parseClock(cdDur.value) || 300); });
    btn(cdBtns, '1:00', '', function () { startCount(60); });
    btn(cdBtns, '5:00', '', function () { startCount(300); });
    btn(cdBtns, '10:00', '', function () { startCount(600); });
    var cdBtns2 = btns(cdBody);
    function pauseResume() {
      var c = mirror.countdown;
      if (c.paused) {
        sendCount({ visible: true, paused: false,
          targetAt: Date.now() + c.pausedRemainingSec * 1000 }, 'countdown resumed');
      } else {
        var remain = Math.max(0, (c.targetAt - Date.now()) / 1000);
        sendCount({ paused: true, pausedRemainingSec: remain },
          'countdown paused at ' + fmtClock(remain));
      }
    }
    btn(cdBtns2, '❚❚ / ▶ Pause-Resume', '', pauseResume);
    btn(cdBtns2, 'Hide', '', function () { sendCount({ visible: false }, 'countdown off'); });

    /* ---------- 4. Featured comment ---------- */
    var fcBody = section('Featured Chat Comment');
    var fcName = field(fcBody, 'Name', inp('text', ''));
    var fcMsg = document.createElement('textarea'); fcMsg.rows = 2;
    field(fcBody, 'Comment (paste it here)', fcMsg);
    var r6 = row(fcBody);
    var fcSrc = document.createElement('select');
    fcSrc.innerHTML = '<option>FEATURED COMMENT</option><option>FACEBOOK COMMENT</option>' +
      '<option>YOUTUBE COMMENT</option><option>FROM THE CROWD</option>';
    field(cell(r6), 'Label', fcSrc);
    var fcHide = field(cell(r6), 'Auto-hide (seconds, 0 = stay)', inp('number', 20));
    var fcBtns = btns(fcBody);
    function showComment() {
      if (!fcName.value.trim() && !fcMsg.value.trim()) {
        statusEl.textContent = 'Type a name or paste a comment first.'; return;
      }
      send({ featuredComment: { visible: true, name: fcName.value.trim(),
        message: fcMsg.value.trim(), source: fcSrc.value,
        shownAt: Date.now(), hideSec: Math.max(0, Number(fcHide.value) || 0) } },
        'featured comment on');
    }
    btn(fcBtns, 'Show Comment', 'cbovp-go', showComment);
    btn(fcBtns, 'Hide', '', function () {
      send({ featuredComment: { visible: false } }, 'featured comment off');
    });
    note(fcBody, 'Manual paste only — nothing is pulled from Facebook automatically, so only real comments you pick go on air.');

    /* ---------- 5. Sponsor force / next / card ---------- */
    var spBody = section('Sponsor Force / Next');
    var spSel = document.createElement('select');
    spSel.innerHTML = SPONSORS.map(function (s) {
      return '<option value="' + s[0] + '">' + s[1] + '</option>';
    }).join('');
    field(spBody, 'Sponsor', spSel);
    var spBtns = btns(spBody);
    function sponsorCard(key) {
      send({ sponsorCard: { visible: true, sponsor: key,
        shownAt: Date.now(), hideSec: 20 } }, 'sponsor card: ' + key);
    }
    btn(spBtns, 'Show Card Now', 'cbovp-go', function () { sponsorCard(spSel.value); });
    btn(spBtns, 'Force Next', '', function () {
      send({ sponsorNext: spSel.value }, 'next sponsor forced: ' + spSel.value);
    });
    var spBtns2 = btns(spBody);
    btn(spBtns2, 'Next Sponsor (rotation)', '', function () {
      send({ sponsorNext: 'next' }, 'sponsor rotation: next up');
    });
    btn(spBtns2, 'Hide Card / Clear Next', '', function () {
      send({ sponsorCard: { visible: false }, sponsorNext: null }, 'sponsor card off, next cleared');
    });
    note(spBody, 'Show Card puts the logo card on air ~20s. Force Next makes that sponsor the next rotation spot; "Next Sponsor" just advances the rotation.');

    root.appendChild(statusEl);

    /* Stream Deck / hotkey dispatch — host wires buttons to these ids */
    function handleAction(id) {
      var m;
      if (id === 'scoreboard.toggle')
        sendScore({ visible: !mirror.scoreboard.visible }, 'scorebug toggle');
      else if ((m = id.match(/^scoreboard\.(home|away)([+-]1)$/))) {
        var inpEl = m[1] === 'home' ? homeScore : awayScore;
        inpEl.value = Math.max(0, (Number(inpEl.value) || 0) + Number(m[2]));
        sendScore({ visible: true }, id);
      }
      else if (id === 'scoreboard.clock') {
        if (mirror.scoreboard.clockRunning) {
          var c = clockNow(); clockIn.value = fmtClock(c);
          sendScore({ clockRunning: false, clockBaseSec: c, clockStartedAt: 0 }, 'clock paused');
        } else {
          sendScore({ visible: true, clockRunning: true,
            clockBaseSec: parseClock(clockIn.value), clockStartedAt: Date.now() }, 'clock running');
        }
      }
      else if (id === 'wxalert.fire') fireAlert();
      else if (id === 'wxalert.clear') send({ wxAlert: { visible: false } }, 'takeover cleared');
      else if (id === 'countdown.start5') startCount(300);
      else if (id === 'countdown.pause') pauseResume();
      else if (id === 'countdown.hide') sendCount({ visible: false }, 'countdown off');
      else if (id === 'comment.show') showComment();
      else if (id === 'comment.hide') send({ featuredComment: { visible: false } }, 'comment off');
      else if (id === 'sponsor.next') send({ sponsorNext: 'next' }, 'sponsor next');
      else if (id === 'sponsor.hide')
        send({ sponsorCard: { visible: false }, sponsorNext: null }, 'sponsor off');
      else if (id.indexOf('sponsor.') === 0) sponsorCard(id.slice(8));
      else if (id === 'overlays.alloff') {
        mirror.scoreboard.visible = false; mirror.countdown.visible = false;
        send({ scoreboard: Object.assign({}, mirror.scoreboard),
          wxAlert: { visible: false }, countdown: Object.assign({}, mirror.countdown),
          featuredComment: { visible: false }, sponsorCard: { visible: false },
          sponsorNext: null }, 'ALL overlays off');
      }
      else return false;
      return true;
    }

    return { handleAction: handleAction, root: root };
  }

  window.CoastBeaconOverlaysPanel = {
    version: 1,
    mount: mount,
    SPONSORS: SPONSORS,
    STREAM_DECK_ACTIONS: STREAM_DECK_ACTIONS
  };
})();
