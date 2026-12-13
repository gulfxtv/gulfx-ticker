/* Coast Beacon — Graphics Studio (SHARED: control room + channel)
   Module 12, Luke Dec 12 2026: "make and deploy graphics."
   Load BEFORE graphics-control.js / graphics-channel.js.
   Provides window.CB_GFX:
     normalize(g)      -> clean graphic object (all fields clamped/escaped-safe)
     render(el, g)     -> build the 1920x1080 design DOM inside el (textContent
                          only — user text is never parsed as HTML)
     injectCSS()       -> design CSS (idempotent)
     qrMatrix(text)    -> QR modules (own compact encoder, byte mode, EC level M,
                          versions 1-10, <=213 UTF-8 bytes; null if too long)
     drawQR(canvas,text,px)
     exportPNG(g)      -> Promise<Blob> 1920x1080 canvas render
     LOGOS / PRESETS / TEMPLATES (8 one-tap templates)
   Logo files are same-origin deployed names (see README for the copy list);
   override per page with window.CB_GFX_LOGOS = {beacon:'...', ...} BEFORE load. */
(function (global) {
  'use strict';

  /* ---------------- logos / presets ---------------- */
  var LOGOS = {
    beacon:     { label: 'Coast Beacon', file: 'gfx-logo-beacon.png', chip: false },
    gulfx:      { label: 'GulfX TV', file: 'gfx-logo-gulfx.png', chip: true }, /* navy X needs the white chip on dark bgs */
    viper:      { label: 'Storm Viper', file: 'gfx-logo-viper.jpg', chip: true },
    greenowl:   { label: 'Green Owl Services Pest Control', file: 'sponsor-greenowl.jpg', chip: true },
    sound228:   { label: 'The Sound 228', file: 'sponsor-sound228.jpg', chip: true },
    burgerbar:  { label: 'The Burger Bar', file: 'sponsor-burgerbar.jpg', chip: true },
    shirtshack: { label: 'Shirt Shack', file: 'sponsor-shirtshack.jpg', chip: true },
    none:       { label: 'No logo', file: null, chip: false }
  };
  if (global.CB_GFX_LOGOS) {
    Object.keys(global.CB_GFX_LOGOS).forEach(function (k) {
      if (LOGOS[k]) LOGOS[k].file = global.CB_GFX_LOGOS[k];
    });
  }
  var PRESETS = {
    beacon: { label: 'Coast Beacon navy/gold', c1: '#123058', c2: '#06101f', accent: '#f5b921', glow: 'rgba(245,185,33,.16)' },
    viper:  { label: 'Storm Viper', c1: '#0a3524', c2: '#020d08', accent: '#7ee787', glow: 'rgba(126,231,135,.15)' },
    gulfx:  { label: 'GulfX TV', c1: '#16235c', c2: '#2a0f24', accent: '#ff7ab6', glow: 'rgba(255,122,182,.16)' }
  };

  function base() {
    return {
      headline: '', kicker: '', subtext: '', bullets: [],
      bgType: 'preset', preset: 'beacon', color1: '#123058', color2: '#06101f',
      photoUrl: '', photoData: '',
      logo: 'beacon', logoCorner: 'tr',
      textScale: 100, textColor: '#ffffff', align: 'left',
      accentOn: true, accentColor: '#f5b921',
      footer: '', qrOn: false, qrUrl: 'https://gulfxtv.com'
    };
  }

  var TEMPLATES = [
    { id: 'announcement', label: 'Announcement', g: { kicker: 'ANNOUNCEMENT',
      headline: 'Big news from the Coast', subtext: 'Here is what is happening and why it matters.',
      bullets: ['First detail goes here', 'Second detail goes here'],
      bgType: 'preset', preset: 'beacon', logo: 'beacon', accentColor: '#f5b921',
      footer: 'Coast Beacon · GulfX TV', qrOn: true, qrUrl: 'https://gulfxtv.com' } },
    { id: 'event', label: 'Event', g: { kicker: 'YOU ARE INVITED',
      headline: 'Sound of the Coast', subtext: 'Saturday, May 15, 2027 · Gates open 10 AM',
      bullets: ['Live music all day', 'Food trucks + market', 'Tickets at gulfxtv.com'],
      bgType: 'preset', preset: 'gulfx', logo: 'gulfx', accentColor: '#ff7ab6',
      footer: 'GulfX TV', qrOn: true, qrUrl: 'https://gulfxtv.com' } },
    { id: 'weather', label: 'Weather', g: { kicker: 'STORM VIPER WEATHER',
      headline: 'Storms likely tonight', subtext: 'Heavy rain and gusty wind along the Coast after 9 PM.',
      bullets: ['Rain chance 80% · 1–2 inches possible', 'Wind gusts to 35 mph', 'Turn around, do not drown'],
      bgType: 'preset', preset: 'viper', logo: 'viper', accentColor: '#7ee787',
      footer: 'Storm Viper Weather · Coast Beacon', qrOn: false } },
    { id: 'sponsor', label: 'Sponsor', g: { kicker: 'BROUGHT TO YOU BY',
      headline: 'Green Owl Services Pest Control', subtext: 'Eco-friendly, pet-safe pest control — zero contracts.',
      bullets: ['OwlGreenServices.com', '(228) 641-2256'],
      bgType: 'gradient', color1: '#14532d', color2: '#052e16', logo: 'greenowl',
      accentColor: '#7ee787', footer: 'Thank you for supporting Coast Beacon', qrOn: false } },
    { id: 'breaking', label: 'Breaking', g: { kicker: 'BREAKING',
      headline: 'Major development on the Coast', subtext: 'Details are still coming in — stay with Coast Beacon.',
      bullets: [],
      bgType: 'gradient', color1: '#8f1414', color2: '#3d0503', logo: 'beacon',
      accentColor: '#ffffff', textScale: 115, footer: 'Coast Beacon · GulfX TV', qrOn: false } },
    { id: 'quote', label: 'Quote', g: { kicker: 'WORDS TO LIVE BY',
      headline: '“The Coast takes care of its own.”', subtext: '— A Gulf Coast neighbor',
      bullets: [], align: 'center',
      bgType: 'preset', preset: 'beacon', logo: 'none', accentColor: '#f5b921',
      footer: 'Coast Beacon', qrOn: false } },
    { id: 'schedule', label: 'Schedule / Lineup', g: { kicker: 'TONIGHT ON THE COAST',
      headline: 'Tonight’s lineup', subtext: '',
      bullets: ['6:30 PM — Evening Coast Check', '7:00 PM — Coast Notes', '8:00 PM — Coast Tonight', 'All night — Coast Beacon rotation'],
      bgType: 'preset', preset: 'beacon', logo: 'beacon', accentColor: '#f5b921',
      footer: 'Coast Beacon · Always on', qrOn: true, qrUrl: 'https://gulfxtv.com' } },
    { id: 'thanks', label: 'Thank You', g: { kicker: 'THANK YOU',
      headline: 'Thanks for watching', subtext: 'You make Coast Beacon possible.',
      bullets: ['Follow GulfX TV on Facebook', 'Share us with a neighbor'],
      align: 'center', bgType: 'preset', preset: 'gulfx', logo: 'gulfx',
      accentColor: '#f5b921', footer: 'GulfX TV · Mississippi Gulf Coast',
      qrOn: true, qrUrl: 'https://gulfxtv.com' } }
  ];

  /* ---------------- normalize ---------------- */
  function str(v, max) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max || 300);
  }
  function color(v, fallback) {
    return /^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : fallback;
  }
  function safeUrl(v) {
    v = str(v, 600).trim();
    if (/^https?:\/\/[^\s"'<>]+$/i.test(v)) return v;
    if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) return v;
    return '';
  }
  function normalize(g) {
    g = (g && typeof g === 'object') ? g : {};
    var d = base(), out = {};
    out.headline = str(g.headline, 180);
    out.kicker = str(g.kicker, 60);
    out.subtext = str(g.subtext, 320);
    out.bullets = (Array.isArray(g.bullets) ? g.bullets : [])
      .map(function (b) { return str(b, 160).trim(); }).filter(Boolean).slice(0, 6);
    out.bgType = ['preset', 'solid', 'gradient', 'photo'].indexOf(g.bgType) >= 0 ? g.bgType : d.bgType;
    out.preset = PRESETS[g.preset] ? g.preset : d.preset;
    out.color1 = color(g.color1, d.color1);
    out.color2 = color(g.color2, d.color2);
    out.photoUrl = safeUrl(g.photoUrl);
    /* dataURL photos: hard cap so control.json / relay never choke.
       240k chars ~ 180KB image. Bigger stays local-only (control side). */
    out.photoData = (typeof g.photoData === 'string' && g.photoData.length <= 240000)
      ? safeUrl(g.photoData) : '';
    if (out.photoData && out.photoData.indexOf('data:') !== 0) out.photoData = '';
    out.logo = LOGOS[g.logo] ? g.logo : d.logo;
    out.logoCorner = ['tl', 'tr', 'bl', 'br'].indexOf(g.logoCorner) >= 0 ? g.logoCorner : d.logoCorner;
    var ts = Number(g.textScale);
    out.textScale = isFinite(ts) ? Math.max(60, Math.min(150, Math.round(ts))) : 100;
    out.textColor = color(g.textColor, d.textColor);
    out.align = ['left', 'center', 'right'].indexOf(g.align) >= 0 ? g.align : d.align;
    out.accentOn = g.accentOn !== false;
    out.accentColor = color(g.accentColor, d.accentColor);
    out.footer = str(g.footer, 160);
    out.qrOn = !!g.qrOn;
    out.qrUrl = safeUrl(g.qrUrl) || d.qrUrl;
    if (out.qrUrl.indexOf('data:') === 0) out.qrUrl = d.qrUrl;
    return out;
  }
  function bgColors(g) {
    if (g.bgType === 'preset') { var p = PRESETS[g.preset]; return { c1: p.c1, c2: p.c2, glow: p.glow }; }
    if (g.bgType === 'solid') return { c1: g.color1, c2: g.color1, glow: 'rgba(255,255,255,.08)' };
    return { c1: g.color1, c2: g.color2, glow: 'rgba(255,255,255,.10)' };
  }

  /* ================= QR encoder (byte mode, EC level M, v1–10) =================
     Written for this module; verified module-for-module against the
     node-qrcode reference implementation in test_graphics.py (forced mask).
     Any mask is valid QR; we pick by the standard penalty rules. */
  var QR_M = [ /* [ecPerBlock, [[blocks,dataCwEach],...]] per version 1..10 */
    [10, [[1, 16]]], [16, [[1, 28]]], [26, [[1, 44]]], [18, [[2, 32]]],
    [24, [[2, 43]]], [16, [[4, 27]]], [18, [[4, 31]]], [22, [[2, 38], [2, 39]]],
    [22, [[3, 36], [2, 37]]], [26, [[4, 43], [1, 44]]]
  ];
  var QR_ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
                  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  var QR_REM = [0, 7, 7, 7, 7, 7, 0, 0, 0, 0];
  var GF_EXP = new Array(512), GF_LOG = new Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
    for (var j = 255; j < 512; j++) GF_EXP[j] = GF_EXP[j - 255];
  })();
  function gfMul(a, b) { return (a && b) ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0; }
  function rsGen(deg) {
    var poly = [1];
    for (var i = 0; i < deg; i++) {
      var next = new Array(poly.length + 1).fill(0);
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= gfMul(poly[j], GF_EXP[i]);
        next[j + 1] ^= poly[j];
      }
      poly = next;
    }
    return poly; /* coefficients, highest degree last-ish (constant first) */
  }
  function rsEncode(data, ecLen) {
    var gen = rsGen(ecLen), res = new Array(ecLen).fill(0);
    data.forEach(function (b) {
      var factor = b ^ res.shift(); res.push(0);
      for (var i = 0; i < ecLen; i++) res[i] ^= gfMul(gen[ecLen - 1 - i], factor);
    });
    return res;
  }
  function utf8(s) {
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.codePointAt(i); if (c > 0xffff) i++;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  function qrDataCodewords(bytes, version) {
    var spec = QR_M[version - 1];
    var dataTotal = spec[1].reduce(function (a, g) { return a + g[0] * g[1]; }, 0);
    var bits = [];
    function push(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); }
    push(0x4, 4);                       /* byte mode */
    push(bytes.length, version >= 10 ? 16 : 8);
    bytes.forEach(function (b) { push(b, 8); });
    var cap = dataTotal * 8;
    push(0, Math.min(4, cap - bits.length));
    while (bits.length % 8) bits.push(0);
    var cw = [];
    for (var i = 0; i < bits.length; i += 8) {
      var v = 0; for (var j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      cw.push(v);
    }
    var pads = [0xec, 0x11], p = 0;
    while (cw.length < dataTotal) cw.push(pads[p++ % 2]);
    return cw;
  }
  function qrFinalBits(bytes, version) {
    var spec = QR_M[version - 1], ecLen = spec[0];
    var data = qrDataCodewords(bytes, version);
    var blocks = [], ecBlocks = [], off = 0;
    spec[1].forEach(function (grp) {
      for (var i = 0; i < grp[0]; i++) {
        var block = data.slice(off, off + grp[1]); off += grp[1];
        blocks.push(block); ecBlocks.push(rsEncode(block, ecLen));
      }
    });
    var out = [], maxLen = Math.max.apply(null, blocks.map(function (b) { return b.length; }));
    for (var i = 0; i < maxLen; i++) blocks.forEach(function (b) { if (i < b.length) out.push(b[i]); });
    for (var j = 0; j < ecLen; j++) ecBlocks.forEach(function (b) { out.push(b[j]); });
    var bits = [];
    out.forEach(function (b) { for (var k = 7; k >= 0; k--) bits.push((b >> k) & 1); });
    for (var r = 0; r < QR_REM[version - 1]; r++) bits.push(0);
    return bits;
  }
  function qrBuild(version, bits, mask) {
    var size = version * 4 + 17;
    var mod = [], fn = [];
    for (var y = 0; y < size; y++) { mod.push(new Array(size).fill(0)); fn.push(new Array(size).fill(false)); }
    function set(x, yy, v) { if (x >= 0 && x < size && yy >= 0 && yy < size) { mod[yy][x] = v; fn[yy][x] = true; } }
    /* timing */
    for (var i = 0; i < size; i++) { set(i, 6, i % 2 === 0 ? 1 : 0); set(6, i, i % 2 === 0 ? 1 : 0); }
    /* finders + separators */
    function finder(cx, cy) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, (d !== 2 && d !== 4) ? 1 : 0);
      }
    }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    /* alignment */
    var centers = QR_ALIGN[version - 1];
    centers.forEach(function (cy) { centers.forEach(function (cx) {
      var corner = (cx === centers[0] && cy === centers[0]) ||
                   (cx === centers[0] && cy === centers[centers.length - 1]) ||
                   (cx === centers[centers.length - 1] && cy === centers[0]);
      if (centers.length > 1 && corner) return;
      for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++)
        set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1 ? 1 : 0);
    }); });
    /* reserve format areas (+ dark module) */
    for (var f = 0; f < 9; f++) { if (!fn[8][f]) set(f, 8, 0); if (!fn[f][8]) set(8, f, 0); }
    for (var f2 = 0; f2 < 8; f2++) { set(size - 1 - f2, 8, 0); set(8, size - 1 - f2, 0); }
    set(8, size - 8, 1);
    /* version info areas */
    if (version >= 7) for (var v = 0; v < 18; v++) {
      set(Math.floor(v / 3), size - 11 + (v % 3), 0);
      set(size - 11 + (v % 3), Math.floor(v / 3), 0);
    }
    /* data placement, zigzag from bottom-right */
    var masks = [
      function (x, y) { return (x + y) % 2 === 0; },
      function (x, y) { return y % 2 === 0; },
      function (x) { return x % 3 === 0; },
      function (x, y) { return (x + y) % 3 === 0; },
      function (x, y) { return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0; },
      function (x, y) { var p = x * y; return (p % 2) + (p % 3) === 0; },
      function (x, y) { var p = x * y; return ((p % 2) + (p % 3)) % 2 === 0; },
      function (x, y) { return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; }
    ];
    var idx = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var x = right - j;
          var upward = ((right + 1) & 2) === 0;
          var yy = upward ? size - 1 - vert : vert;
          if (!fn[yy][x]) {
            var bit = idx < bits.length ? bits[idx++] : 0;
            if (masks[mask](x, yy)) bit ^= 1;
            mod[yy][x] = bit;
          }
        }
      }
    }
    /* format info: EC level M = 00, BCH(15,5), xor mask 0x5412 */
    var data5 = (0 << 3) | mask, rem = data5;
    for (var b = 0; b < 10; b++) rem = (rem << 1) ^ (((rem >> 9) & 1) ? 0x537 : 0);
    var fmt = ((data5 << 10) | (rem & 0x3ff)) ^ 0x5412;
    function fbit(i) { return (fmt >> i) & 1; }
    var pos1 = [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8],
                [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]];
    pos1.forEach(function (p, i) { mod[p[1]][p[0]] = fbit(14 - i); });
    for (var i2 = 0; i2 < 7; i2++) mod[size - 1 - i2][8] = fbit(14 - i2);
    for (var i3 = 0; i3 < 8; i3++) mod[8][size - 8 + i3] = fbit(7 - i3);
    mod[size - 8][8] = 1;
    /* version info BCH(18,6) */
    if (version >= 7) {
      var vrem = version;
      for (var vb = 0; vb < 12; vb++) vrem = (vrem << 1) ^ (((vrem >> 11) & 1) ? 0x1f25 : 0);
      var vbits = (version << 12) | (vrem & 0xfff);
      for (var vi = 0; vi < 18; vi++) {
        var bit2 = (vbits >> vi) & 1;
        mod[size - 11 + (vi % 3)][Math.floor(vi / 3)] = bit2;
        mod[Math.floor(vi / 3)][size - 11 + (vi % 3)] = bit2;
      }
    }
    return mod;
  }
  function qrPenalty(mod) {
    var size = mod.length, score = 0, x, y, run, last;
    function linePenalty(get) {
      var s = 0; run = 1; last = get(0);
      for (var i = 1; i < size; i++) {
        if (get(i) === last) { run++; }
        else { if (run >= 5) s += run - 2; run = 1; last = get(i); }
      }
      if (run >= 5) s += run - 2;
      return s;
    }
    for (y = 0; y < size; y++) score += linePenalty(function (i) { return mod[y][i]; });
    for (x = 0; x < size; x++) score += linePenalty(function (i) { return mod[i][x]; });
    for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++)
      if (mod[y][x] === mod[y][x + 1] && mod[y][x] === mod[y + 1][x] && mod[y][x] === mod[y + 1][x + 1]) score += 3;
    var pat1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], pat2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    function patPenalty(get) {
      var s = 0;
      for (var i = 0; i + 11 <= size; i++) {
        var m1 = true, m2 = true;
        for (var j = 0; j < 11; j++) {
          if (get(i + j) !== pat1[j]) m1 = false;
          if (get(i + j) !== pat2[j]) m2 = false;
        }
        if (m1 || m2) s += 40;
      }
      return s;
    }
    for (y = 0; y < size; y++) score += patPenalty(function (i) { return mod[y][i]; });
    for (x = 0; x < size; x++) score += patPenalty(function (i) { return mod[i][x]; });
    var dark = 0;
    mod.forEach(function (row) { row.forEach(function (v) { dark += v; }); });
    var pct = dark * 100 / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }
  function qrMatrix(text, forceMask) {
    var bytes = utf8(String(text || ''));
    if (!bytes.length) return null;
    var version = 0;
    for (var v = 1; v <= 10; v++) {
      var dataTotal = QR_M[v - 1][1].reduce(function (a, g) { return a + g[0] * g[1]; }, 0);
      var need = 4 + (v >= 10 ? 16 : 8) + bytes.length * 8;
      if (need <= dataTotal * 8) { version = v; break; }
    }
    if (!version) return null; /* >213 bytes */
    var bits = qrFinalBits(bytes, version);
    if (forceMask != null) return { version: version, size: version * 4 + 17, modules: qrBuild(version, bits, forceMask & 7) };
    var best = null, bestScore = Infinity;
    for (var m = 0; m < 8; m++) {
      var mod = qrBuild(version, bits, m), s = qrPenalty(mod);
      if (s < bestScore) { bestScore = s; best = mod; }
    }
    return { version: version, size: version * 4 + 17, modules: best };
  }
  function drawQR(canvas, text) {
    var qr = qrMatrix(text);
    var ctx = canvas.getContext('2d'), px = canvas.width;
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, px, px);
    if (!qr) return false;
    var quiet = 2, cell = px / (qr.size + quiet * 2);
    ctx.fillStyle = '#0a101a';
    for (var y = 0; y < qr.size; y++) for (var x = 0; x < qr.size; x++)
      if (qr.modules[y][x]) ctx.fillRect((x + quiet) * cell, (y + quiet) * cell, Math.ceil(cell), Math.ceil(cell));
    return true;
  }

  /* ================= DOM renderer (1920x1080 design space) ================= */
  var CSS = [
    '.cbgfx{position:relative;width:1920px;height:1080px;overflow:hidden;',
    ' font-family:"Segoe UI",system-ui,Arial,sans-serif;color:#fff;flex:none}',
    '.cbgfx .g-bg{position:absolute;inset:0}',
    '.cbgfx .g-photo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}',
    '.cbgfx .g-scrim{position:absolute;inset:0}',
    '.cbgfx .g-glow{position:absolute;right:-260px;top:-260px;width:900px;height:900px;border-radius:50%}',
    '.cbgfx .g-ring{position:absolute;right:-180px;bottom:-340px;width:760px;height:760px;border-radius:50%;',
    ' border:3px solid rgba(255,255,255,.10)}',
    '.cbgfx .g-ring2{position:absolute;right:-60px;bottom:-220px;width:520px;height:520px;border-radius:50%;',
    ' border:2px solid rgba(255,255,255,.08)}',
    '.cbgfx .g-accent{position:absolute;left:0;right:0;top:0;height:16px}',
    '.cbgfx .g-body{position:absolute;inset:0;padding:130px 120px 190px;display:flex;',
    ' flex-direction:column;justify-content:center}',
    '.cbgfx .g-kicker{font-weight:800;letter-spacing:7px;text-transform:uppercase}',
    '.cbgfx .g-rule{height:8px;width:150px;border-radius:4px;margin:30px 0 36px}',
    '.cbgfx .g-head{font-weight:900;line-height:1.04;letter-spacing:.2px;overflow-wrap:break-word}',
    '.cbgfx .g-sub{margin-top:34px;line-height:1.32;opacity:.94;max-width:1420px}',
    '.cbgfx .g-bullets{margin-top:44px;display:flex;flex-direction:column;gap:22px}',
    '.cbgfx .g-bullet{display:flex;gap:24px;align-items:flex-start;line-height:1.28}',
    '.cbgfx .g-bullet i{flex:none;width:20px;height:20px;margin-top:16px;transform:rotate(45deg);border-radius:4px}',
    '.cbgfx .g-logo{position:absolute;max-height:170px;max-width:430px;object-fit:contain}',
    '.cbgfx .g-logo.chip{background:#fff;border-radius:18px;padding:14px;box-shadow:0 14px 40px rgba(0,0,0,.4)}',
    '.cbgfx .g-foot{position:absolute;left:120px;right:120px;bottom:56px;display:flex;',
    ' align-items:flex-end;gap:40px}',
    '.cbgfx .g-foottext{font-weight:700;letter-spacing:2.5px;text-transform:uppercase;opacity:.92}',
    '.cbgfx .g-qr{margin-left:auto;text-align:center;flex:none}',
    '.cbgfx .g-qr canvas{background:#fff;border-radius:16px;display:block;box-shadow:0 16px 44px rgba(0,0,0,.45)}',
    '.cbgfx .g-qrlab{margin-top:12px;font-weight:800;letter-spacing:3px}'
  ].join('\n');
  var cssDone = false;
  function injectCSS() {
    if (cssDone || document.getElementById('cbgfx-css')) { cssDone = true; return; }
    var s = document.createElement('style'); s.id = 'cbgfx-css'; s.textContent = CSS;
    document.head.appendChild(s); cssDone = true;
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function render(host, raw) {
    injectCSS();
    var g = normalize(raw), cols = bgColors(g), scale = g.textScale / 100;
    host.innerHTML = '';
    var root = el('div', 'cbgfx');
    root.style.color = g.textColor;
    var bg = el('div', 'g-bg');
    bg.style.background = 'linear-gradient(155deg,' + cols.c1 + ' 0%,' + cols.c2 + ' 78%)';
    root.appendChild(bg);
    var photoSrc = g.bgType === 'photo' ? (g.photoData || g.photoUrl) : '';
    if (photoSrc) {
      var img = el('img', 'g-photo'); img.alt = ''; img.src = photoSrc;
      root.appendChild(img);
      var scrim = el('div', 'g-scrim');
      scrim.style.background = 'linear-gradient(90deg,rgba(3,8,18,.78) 0%,rgba(3,8,18,.45) 58%,rgba(3,8,18,.25) 100%),' +
        'linear-gradient(0deg,rgba(3,8,18,.72),transparent 42%)';
      root.appendChild(scrim);
    } else {
      var glow = el('div', 'g-glow');
      glow.style.background = 'radial-gradient(circle,' + cols.glow + ' 0%,transparent 65%)';
      root.appendChild(glow);
      root.appendChild(el('div', 'g-ring'));
      root.appendChild(el('div', 'g-ring2'));
    }
    if (g.accentOn) {
      var acc = el('div', 'g-accent'); acc.style.background = g.accentColor;
      root.appendChild(acc);
    }
    var body = el('div', 'g-body');
    body.style.textAlign = g.align;
    body.style.alignItems = g.align === 'center' ? 'center' : (g.align === 'right' ? 'flex-end' : 'flex-start');
    if (g.qrOn) body.style.paddingRight = '430px';
    if (g.kicker) {
      var kick = el('div', 'g-kicker', g.kicker);
      kick.style.fontSize = Math.round(36 * scale) + 'px';
      kick.style.color = g.accentOn ? g.accentColor : g.textColor;
      body.appendChild(kick);
      var rule = el('div', 'g-rule');
      rule.style.background = g.accentOn ? g.accentColor : 'rgba(255,255,255,.35)';
      body.appendChild(rule);
    }
    var head = el('div', 'g-head', g.headline || 'Your headline');
    head.style.fontSize = Math.round(104 * scale) + 'px';
    if (photoSrc) head.style.textShadow = '0 4px 30px rgba(0,0,0,.65)';
    body.appendChild(head);
    if (g.subtext) {
      var sub = el('div', 'g-sub', g.subtext);
      sub.style.fontSize = Math.round(45 * scale) + 'px';
      body.appendChild(sub);
    }
    if (g.bullets.length) {
      var list = el('div', 'g-bullets');
      g.bullets.forEach(function (b) {
        var row = el('div', 'g-bullet');
        row.style.fontSize = Math.round(42 * scale) + 'px';
        if (g.align === 'right') row.style.flexDirection = 'row-reverse';
        var mark = el('i'); mark.style.background = g.accentColor;
        row.appendChild(mark);
        row.appendChild(el('span', '', b));
        list.appendChild(row);
      });
      body.appendChild(list);
    }
    root.appendChild(body);
    var logo = LOGOS[g.logo];
    if (logo && logo.file) {
      var limg = el('img', 'g-logo' + (logo.chip ? ' chip' : ''));
      limg.alt = logo.label; limg.src = logo.file;
      var pos = { tl: ['top', 'left'], tr: ['top', 'right'], bl: ['bottom', 'left'], br: ['bottom', 'right'] }[g.logoCorner];
      limg.style[pos[0]] = (g.logoCorner[0] === 'b' && g.qrOn && g.logoCorner === 'br') ? '400px' : '64px';
      if (g.logoCorner[0] === 'b') limg.style.bottom = g.qrOn && g.logoCorner === 'br' ? '430px' : '150px';
      limg.style[pos[1]] = '72px';
      limg.onerror = function () { limg.style.display = 'none'; };
      root.appendChild(limg);
    }
    var foot = el('div', 'g-foot');
    if (g.footer) {
      var ft = el('div', 'g-foottext', g.footer);
      ft.style.fontSize = '30px';
      foot.appendChild(ft);
    }
    if (g.qrOn) {
      var qbox = el('div', 'g-qr');
      var qc = document.createElement('canvas'); qc.width = qc.height = 252;
      drawQR(qc, g.qrUrl);
      qbox.appendChild(qc);
      var lab = el('div', 'g-qrlab', 'SCAN ME');
      lab.style.fontSize = '26px'; lab.style.color = g.textColor;
      qbox.appendChild(lab);
      foot.appendChild(qbox);
      foot.style.bottom = '48px';
    }
    if (g.footer || g.qrOn) root.appendChild(foot);
    host.appendChild(root);
    return g;
  }

  /* ================= PNG export (1920x1080 canvas) ================= */
  function loadImg(src, cors) {
    return new Promise(function (resolve) {
      if (!src) return resolve(null);
      var img = new Image();
      if (cors && /^https?:/i.test(src)) img.crossOrigin = 'anonymous';
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = src;
    });
  }
  function wrap(ctx, text, maxW) {
    var words = String(text || '').split(/\s+/).filter(Boolean), lines = [], line = '';
    words.forEach(function (w) {
      var trial = line ? line + ' ' + w : w;
      if (ctx.measureText(trial).width > maxW && line) { lines.push(line); line = w; }
      else line = trial;
    });
    if (line) lines.push(line);
    return lines;
  }
  /* Resolves {blob, warnings:[...]} — a cross-origin photo/logo that taints
     or fails to load is dropped with a warning, never a silent blank. */
  function exportPNG(raw) {
    var g = normalize(raw), cols = bgColors(g), scale = g.textScale / 100;
    var warnings = [];
    var photoSrc = g.bgType === 'photo' ? (g.photoData || g.photoUrl) : '';
    var logo = LOGOS[g.logo];
    return Promise.all([loadImg(photoSrc, true), loadImg(logo && logo.file, true)]).then(function (imgs) {
      var canvas = document.createElement('canvas');
      canvas.width = 1920; canvas.height = 1080;
      var ctx = canvas.getContext('2d');
      var grad = ctx.createLinearGradient(0, 0, 1500, 1080);
      grad.addColorStop(0, cols.c1); grad.addColorStop(0.78, cols.c2); grad.addColorStop(1, cols.c2);
      ctx.fillStyle = grad; ctx.fillRect(0, 0, 1920, 1080);
      if (photoSrc && imgs[0]) {
        var iw = imgs[0].naturalWidth, ih = imgs[0].naturalHeight;
        var s = Math.max(1920 / iw, 1080 / ih), w = iw * s, h = ih * s;
        ctx.drawImage(imgs[0], (1920 - w) / 2, (1080 - h) / 2, w, h);
        var sc = ctx.createLinearGradient(0, 0, 1920, 0);
        sc.addColorStop(0, 'rgba(3,8,18,.78)'); sc.addColorStop(0.58, 'rgba(3,8,18,.45)');
        sc.addColorStop(1, 'rgba(3,8,18,.25)');
        ctx.fillStyle = sc; ctx.fillRect(0, 0, 1920, 1080);
        var sc2 = ctx.createLinearGradient(0, 1080, 0, 620);
        sc2.addColorStop(0, 'rgba(3,8,18,.72)'); sc2.addColorStop(1, 'rgba(3,8,18,0)');
        ctx.fillStyle = sc2; ctx.fillRect(0, 0, 1920, 1080);
      } else {
        if (photoSrc) warnings.push('photo could not be loaded for export (cross-origin?) — exported on the color background');
        var glow = ctx.createRadialGradient(1650, 60, 60, 1650, 60, 760);
        glow.addColorStop(0, cols.glow); glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow; ctx.fillRect(0, 0, 1920, 1080);
        ctx.strokeStyle = 'rgba(255,255,255,.10)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(1920 - 180 + 380, 1080 + 40, 380, 0, 7); ctx.stroke();
      }
      if (g.accentOn) { ctx.fillStyle = g.accentColor; ctx.fillRect(0, 0, 1920, 16); }
      var maxW = g.qrOn ? 1920 - 240 - 310 : 1920 - 240;
      var x0 = g.align === 'center' ? 960 : (g.align === 'right' ? 1920 - 120 - (g.qrOn ? 310 : 0) : 120);
      ctx.textAlign = g.align;
      ctx.textBaseline = 'top';
      /* measure block height first so it centers like the DOM version */
      var blocks = [];
      if (g.kicker) blocks.push({ t: 'kicker', h: 36 * scale + 30 + 44 });
      ctx.font = '900 ' + Math.round(104 * scale) + 'px "Segoe UI",Arial,sans-serif';
      var headLines = wrap(ctx, g.headline || 'Your headline', maxW);
      blocks.push({ t: 'head', lines: headLines, h: headLines.length * 108 * scale });
      var subLines = [];
      if (g.subtext) {
        ctx.font = Math.round(45 * scale) + 'px "Segoe UI",Arial,sans-serif';
        subLines = wrap(ctx, g.subtext, Math.min(maxW, 1420));
        blocks.push({ t: 'sub', lines: subLines, h: 34 + subLines.length * 60 * scale });
      }
      var bulletLines = [];
      if (g.bullets.length) {
        ctx.font = Math.round(42 * scale) + 'px "Segoe UI",Arial,sans-serif';
        var bh = 44;
        g.bullets.forEach(function (b) {
          var ls = wrap(ctx, b, maxW - 60);
          bulletLines.push(ls); bh += ls.length * 54 * scale + 22;
        });
        blocks.push({ t: 'bullets', h: bh - 22 });
      }
      var totalH = blocks.reduce(function (a, b) { return a + b.h; }, 0);
      /* audit Dec 12: long headline+bullets ran off the bottom silently.
         Shrink the text block to fit the safe area instead. */
      var fit = totalH > 800 ? Math.max(0.45, 800 / totalH) : 1;
      if (fit < 1) warnings.push('text was long — shrunk to ' + Math.round(fit * 100) + '% to fit the frame');
      var y = fit < 1 ? (1080 - 190 - totalH) / 2 + 40
                      : Math.max(120, (1080 - 190 - totalH) / 2 + 40);
      ctx.save();
      if (fit < 1) { ctx.translate(960, 500); ctx.scale(fit, fit); ctx.translate(-960, -500); }
      blocks.forEach(function (b) {
        if (b.t === 'kicker') {
          ctx.font = '800 ' + Math.round(36 * scale) + 'px "Segoe UI",Arial,sans-serif';
          ctx.fillStyle = g.accentOn ? g.accentColor : g.textColor;
          try { ctx.letterSpacing = '7px'; } catch (e) {}
          ctx.fillText(g.kicker.toUpperCase(), x0, y);
          try { ctx.letterSpacing = '0px'; } catch (e) {}
          var rx = g.align === 'center' ? 960 - 75 : (g.align === 'right' ? x0 - 150 : x0);
          ctx.fillStyle = g.accentOn ? g.accentColor : 'rgba(255,255,255,.35)';
          ctx.fillRect(rx, y + 36 * scale + 30, 150, 8);
          y += b.h;
        } else if (b.t === 'head') {
          ctx.font = '900 ' + Math.round(104 * scale) + 'px "Segoe UI",Arial,sans-serif';
          ctx.fillStyle = g.textColor;
          if (photoSrc && imgs[0]) { ctx.shadowColor = 'rgba(0,0,0,.65)'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 4; }
          b.lines.forEach(function (ln) { ctx.fillText(ln, x0, y); y += 108 * scale; });
          ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
        } else if (b.t === 'sub') {
          y += 34;
          ctx.font = Math.round(45 * scale) + 'px "Segoe UI",Arial,sans-serif';
          ctx.fillStyle = g.textColor; ctx.globalAlpha = 0.94;
          b.lines.forEach(function (ln) { ctx.fillText(ln, x0, y); y += 60 * scale; });
          ctx.globalAlpha = 1;
        } else if (b.t === 'bullets') {
          y += 44;
          ctx.font = Math.round(42 * scale) + 'px "Segoe UI",Arial,sans-serif';
          bulletLines.forEach(function (ls) {
            var bx = g.align === 'center' ? 960 - Math.min(maxW, 1100) / 2
              : (g.align === 'right' ? x0 - 24 : x0 + 10);
            var tx = g.align === 'center' ? bx + 50 : (g.align === 'right' ? x0 - 50 : x0 + 50);
            ctx.save();
            ctx.translate(bx + (g.align === 'right' ? -10 : 10), y + 26 * scale);
            ctx.rotate(Math.PI / 4); ctx.fillStyle = g.accentColor;
            ctx.fillRect(-10, -10, 20, 20); ctx.restore();
            ctx.fillStyle = g.textColor;
            var savedAlign = ctx.textAlign;
            if (g.align === 'center') ctx.textAlign = 'left';
            ls.forEach(function (ln) { ctx.fillText(ln, tx, y); y += 54 * scale; });
            ctx.textAlign = savedAlign;
            y += 22;
          });
          y -= 22;
        }
      });
      ctx.restore();
      /* logo */
      if (logo && logo.file) {
        if (imgs[1]) {
          var lw = imgs[1].naturalWidth, lh = imgs[1].naturalHeight;
          var ls2 = Math.min(430 / lw, 170 / lh, 1);
          if (logo.chip) ls2 = Math.min(402 / lw, 142 / lh, 1);
          var dw = lw * ls2, dh = lh * ls2;
          var lx = g.logoCorner[1] === 'r' ? 1920 - 72 - dw : 72;
          var ly = g.logoCorner[0] === 't' ? 64
            : (1080 - (g.qrOn && g.logoCorner === 'br' ? 430 : 150) - dh);
          if (logo.chip) {
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(lx - 14, ly - 14, dw + 28, dh + 28, 18);
            else ctx.rect(lx - 14, ly - 14, dw + 28, dh + 28);
            ctx.fill();
          }
          ctx.drawImage(imgs[1], lx, ly, dw, dh);
        } else warnings.push('logo "' + logo.label + '" could not be loaded for export — exported without it');
      }
      /* footer + QR */
      if (g.footer) {
        ctx.font = '700 30px "Segoe UI",Arial,sans-serif';
        ctx.fillStyle = g.textColor; ctx.globalAlpha = 0.92; ctx.textAlign = 'left';
        try { ctx.letterSpacing = '2.5px'; } catch (e) {}
        ctx.fillText(g.footer.toUpperCase(), 120, 1080 - 56 - 34);
        try { ctx.letterSpacing = '0px'; } catch (e) {}
        ctx.globalAlpha = 1;
      }
      if (g.qrOn) {
        var qc = document.createElement('canvas'); qc.width = qc.height = 252;
        if (drawQR(qc, g.qrUrl)) {
          ctx.drawImage(qc, 1920 - 120 - 252, 1080 - 48 - 252 - 44);
          ctx.font = '800 26px "Segoe UI",Arial,sans-serif';
          ctx.fillStyle = g.textColor; ctx.textAlign = 'center';
          try { ctx.letterSpacing = '3px'; } catch (e) {}
          ctx.fillText('SCAN ME', 1920 - 120 - 126, 1080 - 48 - 34);
          try { ctx.letterSpacing = '0px'; } catch (e) {}
        } else warnings.push('QR URL too long to encode (>213 bytes) — exported without QR');
      }
      return new Promise(function (resolve) {
        try {
          canvas.toBlob(function (blob) { resolve({ blob: blob, warnings: warnings }); }, 'image/png');
        } catch (e) {
          /* tainted canvas (cross-origin image without CORS): retry without
             photo/logo rather than failing the export outright */
          warnings.push('canvas tainted by a cross-origin image — re-exported without photo/logo');
          var g2 = normalize(g); g2.bgType = g2.bgType === 'photo' ? 'gradient' : g2.bgType;
          g2.photoUrl = ''; g2.photoData = ''; g2.logo = 'none';
          exportPNG(g2).then(function (r) {
            resolve({ blob: r.blob, warnings: warnings.concat(r.warnings) });
          });
        }
      });
    });
  }

  global.CB_GFX = {
    LOGOS: LOGOS, PRESETS: PRESETS, TEMPLATES: TEMPLATES,
    base: base, normalize: normalize, render: render, injectCSS: injectCSS,
    qrMatrix: qrMatrix, drawQR: drawQR, exportPNG: exportPNG,
    PHOTO_STATE_CAP: 240000
  };
})(window);
