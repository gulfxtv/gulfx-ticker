/* Coast Beacon — Lower Third Templates (shared: control room + channel)
   Modules 10+11, Luke Dec 12 2026. Defines window.CB_LT:
     CB_LT.TEMPLATES   array of template defs (12)
     CB_LT.byId(id)    def or null
     CB_LT.resolve(id, customList) -> effective def (custom templates ride a base)
     CB_LT.render(el, opts)  paint a lower third into el (opts below)
     CB_LT.injectCSS() add stylesheet once
     CB_LT.LEGACY      old style -> templateId map (beacon/viper/gulfx/minimal)
   opts: {templateId, name, title, kicker, color, anim, visible, custom}
   All text goes through textContent — no HTML injection from names/titles.
   Sizing: .cblt font-size is the scale knob (name = 1.65em). Channel uses
   33px (~54px name, matching legacy #ctl-lt), control preview ~13-20px. */
(function (global) {
  'use strict';
  function C(id, label, accent, bg, fg, sub, kickBg, kickFg) {
    return { id: id, label: label, accent: accent, bg: bg, fg: fg, sub: sub,
             kickBg: kickBg || accent, kickFg: kickFg || '#0b1526' };
  }
  var TEMPLATES = [
    { id: 'news', label: 'News', kicker: 'COAST NEWS', anim: 'slide',
      sample: ['Luke Gray', 'Reporting from Gulfport'],
      colors: [C('navy', 'Navy / Red', '#e03a3a', 'linear-gradient(90deg,#0d2138,#123058)', '#fff', '#bcd6f2', '#e03a3a', '#fff'),
               C('white', 'White / Navy', '#123058', 'linear-gradient(90deg,#f4f7fb,#dbe7f4)', '#10233c', '#3c5a7d', '#123058', '#fff'),
               C('gold', 'Navy / Gold', '#f5b921', 'linear-gradient(90deg,#0b2447,#071426)', '#fff', '#ffe9a8')] },
    { id: 'weather', label: 'Weather / Storm Viper', kicker: 'STORM VIPER WEATHER', anim: 'slide',
      sample: ['Storm Viper', 'Gulfport 78° · Rain chances rising tonight'],
      colors: [C('viper', 'Viper Green', '#7ee787', 'linear-gradient(90deg,#06281a,#0b3d26)', '#fff', '#c9f5d2', '#7ee787', '#06281a'),
               C('storm', 'Storm Navy', '#38bdf8', 'linear-gradient(90deg,#071a30,#0d2c4d)', '#fff', '#bfe6ff', '#38bdf8', '#06263d'),
               C('alert', 'Alert Amber', '#ffb020', 'linear-gradient(90deg,#2b1a02,#453005)', '#fff', '#ffe3ae', '#ffb020', '#2b1a02')] },
    { id: 'sports', label: 'Sports', kicker: 'COAST SPORTS', anim: 'slide',
      sample: ['Biloxi Shuckers', 'Final · Shuckers 6, Biscuits 3'],
      colors: [C('field', 'Field Green', '#4ade80', 'linear-gradient(90deg,#0a2e1a,#124d2c)', '#fff', '#d3f8df', '#f5b921'),
               C('navy', 'Navy / Gold', '#f5b921', 'linear-gradient(90deg,#0b2447,#123058)', '#fff', '#ffe9a8'),
               C('red', 'Red / White', '#e03a3a', 'linear-gradient(90deg,#3d0a0a,#5c1212)', '#fff', '#ffd7d7', '#e03a3a', '#fff')] },
    { id: 'interview', label: 'Interview / Guest', kicker: 'LIVE GUEST', anim: 'fade',
      sample: ['Jane Coast', 'Executive Director, Coastal Mississippi'],
      colors: [C('soft', 'Soft Navy', '#7cc4ff', 'rgba(8,20,38,.94)', '#fff', '#cfe6ff', '#7cc4ff', '#08263d'),
               C('warm', 'Warm Gold', '#f5b921', 'rgba(30,22,4,.94)', '#fff', '#ffe9a8'),
               C('plum', 'Plum', '#e879f9', 'rgba(38,8,44,.94)', '#fff', '#f5d0fe', '#e879f9', '#2e0633')] },
    { id: 'event', label: 'Event', kicker: 'HAPPENING ON THE COAST', anim: 'flip',
      sample: ['Sound of the Coast', 'May 15–16, 2027 · Mississippi Gulf Coast'],
      colors: [C('fest', 'Festival Gold', '#f5b921', 'linear-gradient(90deg,#241a02,#453005)', '#fff', '#ffe9a8'),
               C('teal', 'Teal Night', '#2dd4bf', 'linear-gradient(90deg,#04231f,#0a3d36)', '#fff', '#ccfbf1', '#2dd4bf', '#04231f'),
               C('pink', 'Sunset Pink', '#ff7ab6', 'linear-gradient(90deg,#33101f,#4d1830)', '#fff', '#ffd9e9', '#ff7ab6', '#33101f')] },
    { id: 'sponsor', label: 'Sponsor', kicker: 'BROUGHT TO YOU BY', anim: 'fade',
      sample: ['Green Owl Services Pest Control', 'OwlGreenServices.com · (228) 641-2256'],
      colors: [C('gold', 'Gold Chip', '#f5b921', 'linear-gradient(90deg,#0b2447,#071426)', '#fff', '#ffe9a8'),
               C('green', 'Owl Green', '#4ade80', 'linear-gradient(90deg,#14532d,#052e16)', '#fff', '#dcfce7', '#4ade80', '#052e16'),
               C('white', 'Clean White', '#123058', 'linear-gradient(90deg,#ffffff,#e8eef6)', '#10233c', '#3c5a7d', '#f5b921', '#12233c')] },
    { id: 'breaking', label: 'Breaking', kicker: 'BREAKING', anim: 'slide',
      sample: ['I-10 Westbound Closed', 'Crash near mile marker 34 · Expect delays'],
      colors: [C('red', 'Breaking Red', '#ff5347', 'linear-gradient(90deg,#7d130d,#a81c12)', '#fff', '#ffd7d2', '#fff', '#a81c12'),
               C('dark', 'Dark Red', '#e03a3a', 'linear-gradient(90deg,#1a0505,#3d0a0a)', '#fff', '#ffb3ab', '#e03a3a', '#fff')] },
    { id: 'minimal', label: 'Minimal', kicker: '', anim: 'fade',
      sample: ['Luke Gray', 'GulfX TV'],
      colors: [C('glass', 'Glass', '#f5b921', 'rgba(0,0,0,.55)', '#fff', '#d7e3f0'),
               C('light', 'Light Glass', '#123058', 'rgba(255,255,255,.82)', '#10233c', '#3c5a7d'),
               C('none', 'Text Only', '#f5b921', 'transparent', '#fff', '#eaf2fb')] },
    { id: 'gulfx', label: 'GulfX TV', kicker: 'GULFX TV', anim: 'flip',
      sample: ['Luke Gray', 'GulfX TV · The Coast, live'],
      colors: [C('pink', 'GulfX Pink', '#ff7ab6', 'linear-gradient(90deg,#1c0f2e,#33194d)', '#fff', '#ffd9e9', '#ff7ab6', '#33101f'),
               C('navy', 'Navy / Pink', '#ff7ab6', 'linear-gradient(90deg,#0b2447,#123058)', '#fff', '#ffd9e9', '#ff7ab6', '#33101f'),
               C('gold', 'Navy / Gold', '#f5b921', 'linear-gradient(90deg,#0b2447,#071426)', '#fff', '#ffe9a8')] },
    { id: 'beacon', label: 'Coast Beacon', kicker: 'COAST BEACON', anim: 'slide',
      sample: ['Coast Beacon', 'Your Coast, 24/7'],
      colors: [C('navygold', 'Navy / Gold', '#f5b921', 'linear-gradient(90deg,#0b2447,#071426)', '#fff', '#9fc2e8'),
               C('deep', 'Deep Sea', '#38bdf8', 'linear-gradient(90deg,#04121f,#082a44)', '#fff', '#bfe6ff', '#38bdf8', '#06263d'),
               C('dawn', 'Dawn', '#ffb020', 'linear-gradient(90deg,#2b1602,#4d2a05)', '#fff', '#ffe3ae', '#ffb020', '#2b1602')] },
    { id: 'music', label: 'Music / Coast Notes', kicker: 'COAST NOTES', anim: 'flip',
      sample: ['The Sound 228', 'Coast rock & metal, all day'],
      colors: [C('vinyl', 'Vinyl Purple', '#c084fc', 'linear-gradient(90deg,#1e0a33,#33194d)', '#fff', '#ecd9ff', '#c084fc', '#2e0633'),
               C('amp', 'Amp Red', '#ff5347', 'linear-gradient(90deg,#26060a,#0b0b10)', '#fff', '#ffd7d2', '#ff5347', '#fff'),
               C('gold', 'Stage Gold', '#f5b921', 'linear-gradient(90deg,#241a02,#120c02)', '#fff', '#ffe9a8')] },
    { id: 'community', label: 'Community', kicker: 'COAST COMMUNITY', anim: 'fade',
      sample: ['Beacon Awards', 'Nominations open January 1, 2027'],
      colors: [C('teal', 'Teal', '#2dd4bf', 'linear-gradient(90deg,#04231f,#0a3d36)', '#fff', '#ccfbf1', '#2dd4bf', '#04231f'),
               C('sky', 'Sky', '#7cc4ff', 'linear-gradient(90deg,#0a2440,#123a63)', '#fff', '#d9efff', '#7cc4ff', '#08263d'),
               C('coral', 'Coral', '#ff8a66', 'linear-gradient(90deg,#33150c,#4d2113)', '#fff', '#ffe0d4', '#ff8a66', '#33150c')] }
  ];
  var LEGACY = { beacon: 'beacon', viper: 'weather', gulfx: 'gulfx', minimal: 'minimal' };
  var LEGACY_BACK = { beacon: 'beacon', weather: 'viper', gulfx: 'gulfx', minimal: 'minimal' };

  var CSS = [
    '.cblt{position:relative;display:inline-block;max-width:100%;box-sizing:border-box;',
    ' font-family:"Segoe UI",system-ui,Arial,sans-serif;text-align:left;',
    ' opacity:0;pointer-events:none;will-change:transform,opacity}',
    '.cblt .cblt-card{position:relative;overflow:hidden;border-radius:.28em;',
    ' background:var(--lt-bg);color:var(--lt-fg);padding:.62em 1em .68em 1.05em;',
    ' box-shadow:0 .35em 1.4em rgba(0,0,0,.45)}',
    '.cblt .cblt-card:before{content:"";position:absolute;left:0;top:0;bottom:0;width:.3em;background:var(--lt-acc)}',
    '.cblt .cblt-kick{display:inline-block;background:var(--lt-kickbg);color:var(--lt-kickfg);',
    ' font-size:.52em;font-weight:900;letter-spacing:.16em;padding:.28em .7em;border-radius:.3em;',
    ' margin-bottom:.42em;text-transform:uppercase;white-space:nowrap}',
    '.cblt .cblt-kick:empty{display:none}',
    '.cblt .cblt-name{display:block;font-size:1.65em;font-weight:850;line-height:1.05;letter-spacing:.01em}',
    '.cblt .cblt-title{display:block;font-size:.95em;font-weight:600;line-height:1.25;color:var(--lt-sub);margin-top:.18em}',
    '.cblt .cblt-title:empty{display:none}',
    /* per-template character */
    '.cblt-breaking .cblt-card{border-radius:.14em}.cblt-breaking .cblt-kick{animation:cbltpulse 1.15s ease-in-out infinite}',
    '@keyframes cbltpulse{50%{filter:brightness(1.5)}}',
    '.cblt-sports .cblt-card{transform:skewX(-6deg);border-radius:.16em}',
    '.cblt-sports .cblt-in{transform:skewX(6deg)}',
    '.cblt-weather .cblt-card:after{content:"";position:absolute;right:-1.2em;top:-1.2em;width:4.6em;height:4.6em;',
    ' border-radius:50%;background:radial-gradient(circle,var(--lt-acc) 0 18%,transparent 19%);opacity:.35}',
    '.cblt-interview .cblt-card{border-radius:.9em}.cblt-interview .cblt-kick{border-radius:999px}',
    '.cblt-interview .cblt-kick:before{content:"";display:inline-block;width:.62em;height:.62em;border-radius:50%;',
    ' background:#e03a3a;margin-right:.55em;vertical-align:-.02em;animation:cbltpulse 1.4s infinite}',
    '.cblt-event .cblt-card{border:2px dashed var(--lt-acc)}',
    '.cblt-sponsor .cblt-kick{letter-spacing:.3em}',
    '.cblt-minimal .cblt-card{box-shadow:none}.cblt-minimal .cblt-card:before{display:none}',
    '.cblt-minimal .cblt-name{font-weight:700;text-shadow:0 2px 10px rgba(0,0,0,.6)}',
    '.cblt-minimal .cblt-title{text-shadow:0 1px 8px rgba(0,0,0,.6)}',
    '.cblt-gulfx .cblt-name{font-style:italic}',
    '.cblt-beacon .cblt-card:after{content:"";position:absolute;right:0;top:0;bottom:0;width:.55em;',
    ' background:repeating-linear-gradient(180deg,var(--lt-acc) 0 .55em,transparent .55em 1.1em);opacity:.85}',
    '.cblt-music .cblt-card{border-radius:.9em .28em .9em .28em}',
    '.cblt-news .cblt-name{text-transform:uppercase;letter-spacing:.02em}',
    /* animations: resting (hidden) state per anim, .on = shown */
    '.cblt{transition:transform .55s cubic-bezier(.2,.8,.3,1),opacity .4s ease}',
    '.cblt.anim-slide{transform:translateX(-115%)}',
    '.cblt.anim-fade{transform:translateY(.45em)}',
    '.cblt.anim-flip{transform:perspective(900px) rotateX(88deg);transform-origin:50% 100%}',
    '.cblt.on{transform:none;opacity:1}',
    '@media (prefers-reduced-motion:reduce){.cblt{transition:opacity .2s}.cblt-breaking .cblt-kick,.cblt-interview .cblt-kick:before{animation:none}}'
  ].join('\n');

  function injectCSS() {
    if (document.getElementById('cblt-css')) return;
    var s = document.createElement('style'); s.id = 'cblt-css'; s.textContent = CSS;
    document.head.appendChild(s);
  }
  function byId(id) {
    for (var i = 0; i < TEMPLATES.length; i++) if (TEMPLATES[i].id === id) return TEMPLATES[i];
    return null;
  }
  /* Custom template: {id:'custom-…', label, base, color, anim, kicker, name, title}.
     resolve() returns a def-shaped object so render/control treat it uniformly. */
  function resolve(id, customList) {
    var base = byId(id);
    if (base) return base;
    var list = Array.isArray(customList) ? customList : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) {
        var b = byId(list[i].base) || byId('beacon');
        return { id: list[i].id, label: list[i].label || 'Custom', kicker: list[i].kicker != null ? list[i].kicker : b.kicker,
                 anim: list[i].anim || b.anim, sample: [list[i].name || b.sample[0], list[i].title || b.sample[1]],
                 colors: b.colors, base: b.id, custom: true, defColor: list[i].color || null };
      }
    }
    return byId('beacon');
  }
  function pickColor(def, colorId) {
    var cols = def.colors || [];
    for (var i = 0; i < cols.length; i++) if (cols[i].id === colorId) return cols[i];
    if (def.defColor) for (var j = 0; j < cols.length; j++) if (cols[j].id === def.defColor) return cols[j];
    return cols[0];
  }
  var ANIMS = ['slide', 'fade', 'flip'];
  function render(el, opts) {
    opts = opts || {};
    injectCSS();
    var def = resolve(opts.templateId || LEGACY[opts.style] || 'beacon', opts.custom);
    var col = pickColor(def, opts.color);
    var anim = ANIMS.indexOf(opts.anim) >= 0 ? opts.anim : (def.anim || 'slide');
    el.className = 'cblt cblt-' + (def.base || def.id) + ' anim-' + anim + (opts.visible ? ' on' : '');
    el.style.setProperty('--lt-acc', col.accent);
    el.style.setProperty('--lt-bg', col.bg);
    el.style.setProperty('--lt-fg', col.fg);
    el.style.setProperty('--lt-sub', col.sub);
    el.style.setProperty('--lt-kickbg', col.kickBg);
    el.style.setProperty('--lt-kickfg', col.kickFg);
    el.textContent = '';
    var card = document.createElement('div'); card.className = 'cblt-card';
    var inner = document.createElement('div'); inner.className = 'cblt-in';
    var kick = document.createElement('span'); kick.className = 'cblt-kick';
    kick.textContent = String(opts.kicker != null ? opts.kicker : (def.kicker || '')).slice(0, 60);
    var name = document.createElement('b'); name.className = 'cblt-name';
    name.textContent = String(opts.name || '').slice(0, 120);
    var title = document.createElement('span'); title.className = 'cblt-title';
    title.textContent = String(opts.title || '').slice(0, 180);
    inner.appendChild(kick); inner.appendChild(name); inner.appendChild(title);
    card.appendChild(inner); el.appendChild(card);
    return def;
  }
  global.CB_LT = { TEMPLATES: TEMPLATES, LEGACY: LEGACY, LEGACY_BACK: LEGACY_BACK,
                   ANIMS: ANIMS, byId: byId, resolve: resolve, pickColor: pickColor,
                   render: render, injectCSS: injectCSS };
})(typeof window !== 'undefined' ? window : this);
