// In-page checks. Both functions are serialised by page.evaluate, so they must stay self-contained (no imports, no closures).

/** DOM heuristics for one settled screen. opt = { expect: string[], touch, safeTop, safeBottom, minTap, minFont, maxBanner, maxRow, minFill } */
export function pageChecks(opt) {
  const W = innerWidth, H = innerHeight, out = [];
  const LAYER = '[role=dialog],[role=alertdialog],[aria-modal=true]';
  const CTL = 'button,a[href],input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[role=switch],[role=slider],[role=checkbox],[role=link]';
  const rr = (r) => ({ x: Math.round(r.left * 10) / 10, y: Math.round(r.top * 10) / 10, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 });
  const box = (r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom });
  const cssEsc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s);
  function sel(el) {
    const parts = [];
    for (let e = el, d = 0; e && e.nodeType === 1 && d < 5; e = e.parentElement, d++) {
      const tid = e.getAttribute('data-testid');
      if (tid) { parts.unshift(`[data-testid="${tid}"]`); break; }
      if (e.id) { parts.unshift(`#${cssEsc(e.id)}`); break; }
      if (e === document.body) { parts.unshift('body'); break; }
      const cls = [...e.classList].slice(0, 2).map((c) => `.${cssEsc(c)}`).join('');
      parts.unshift(e.tagName.toLowerCase() + cls);
    }
    return parts.join(' > ');
  }
  const txt = (el) => ((el.innerText ?? el.textContent ?? '') + '').trim().replace(/\s+/g, ' ').slice(0, 80) || (el.getAttribute('aria-label') ?? el.getAttribute('alt') ?? '');
  const add = (check, severity, msg, el, extra = {}) =>
    out.push({ check, severity, msg, selector: el ? sel(el) : null, text: el ? txt(el) : null, rects: extra.rects ?? (el ? [rr(el.getBoundingClientRect())] : []), ...extra });
  const vis = (el) => {
    if (el.checkVisibility) return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getClientRects().length > 0;
  };
  const related = (a, b) => a === b || a.contains(b) || b.contains(a);
  const okOverlap = (el) => !!el.closest('[data-vqa-overlay-ok]');
  const scrollsX = (cs) => cs.overflowX === 'auto' || cs.overflowX === 'scroll';
  const scrollsY = (cs) => cs.overflowY === 'auto' || cs.overflowY === 'scroll';
  const clips = (cs) => cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
  /** The element's rect cut by every clipping ancestor and the viewport (null = nothing of it is on screen). */
  function visibleRect(el, r = el.getBoundingClientRect()) {
    let v = box(r);
    // Only ancestors on the containing-block chain clip: an absolute element escapes static overflow ancestors, a fixed one all.
    let pos = getComputedStyle(el).position;
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      const skip = pos === 'fixed' || (pos === 'absolute' && cs.position === 'static');
      if (!skip) pos = cs.position === 'absolute' || cs.position === 'fixed' ? cs.position : 'static';
      if (skip || !clips(cs)) continue;
      const c = a.getBoundingClientRect();
      if (cs.overflowX !== 'visible') { v.l = Math.max(v.l, c.left); v.r = Math.min(v.r, c.right); }
      if (cs.overflowY !== 'visible') { v.t = Math.max(v.t, c.top); v.b = Math.min(v.b, c.bottom); }
    }
    v = { l: Math.max(v.l, 0), t: Math.max(v.t, 0), r: Math.min(v.r, W), b: Math.min(v.b, H) };
    return v.r - v.l > 0.5 && v.b - v.t > 0.5 ? v : null;
  }
  /** Can a scroll container move `el` (rect r) further into view? */
  function scrollable(el, r) {
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a), c = a.getBoundingClientRect();
      if (scrollsY(cs) && a.scrollHeight > a.clientHeight + 1 && ((r.bottom > c.bottom + 1 && a.scrollTop + a.clientHeight < a.scrollHeight - 1) || (r.top < c.top - 1 && a.scrollTop > 0))) return true;
      if (scrollsX(cs) && a.scrollWidth > a.clientWidth + 1 && ((r.right > c.right + 1 && a.scrollLeft + a.clientWidth < a.scrollWidth - 1) || (r.left < c.left - 1 && a.scrollLeft > 0))) return true;
    }
    return false;
  }
  const hit = (v) => document.elementFromPoint((v.l + v.r) / 2, (v.t + v.b) / 2);
  /** The topmost element at the centre of v is in a dialog/sheet `el` is not part of (= `el` sits behind it). */
  const behindLayer = (el, top) => { const L = top && top.closest(LAYER); return !!(L && !L.contains(el)); };

  // Scope: with an aria-modal dialog open, only its contents are on screen for the user.
  const modals = [...document.querySelectorAll('[aria-modal=true]')].filter(vis);
  const scope = modals.length ? modals[modals.length - 1] : document.body;

  // ---------- collect atoms ----------
  const atoms = []; // overlap participants: { el, owner, kind, rects: [{l,t,r,b}] }
  const texts = []; // text-bearing elements: { el, frags: DOMRect[] }
  const ctls = [], surfaces = new Set(), painters = [];
  for (const el of scope.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'template' || tag === 'noscript' || el.closest('svg') !== el && el.closest('svg')) continue;
    if (!vis(el)) continue;
    const isCtl = el.matches(CTL);
    let owner = el; // the control a text/icon belongs to (its pairs with that control are skipped); surfaces own nothing
    if (!isCtl) { const c = el.parentElement?.closest(CTL); if (c && !surfaces.has(c)) owner = c; }
    const frags = [];
    for (const n of el.childNodes) {
      if (n.nodeType !== 3) continue;
      const s = n.data.search(/\S/);
      if (s < 0) continue;
      const rg = document.createRange();
      rg.setStart(n, s); rg.setEnd(n, n.data.replace(/\s+$/, '').length);
      for (const r of rg.getClientRects()) if (r.width > 0.5 && r.height > 0.5) frags.push(r);
    }
    if (frags.length) texts.push({ el, frags });
    if (isCtl) {
      ctls.push(el);
      // A control covering >= 10% of the screen is a surface (the battle's tap area): HUD text on top of it is by design.
      const v = visibleRect(el), r = el.getBoundingClientRect();
      if (r.width * r.height >= 0.1 * W * H) surfaces.add(el);
      else if (v) atoms.push({ el, owner, kind: 'ctl', rects: [{ ...v, fa: r.width * r.height }] });
    }
    else if (tag === 'img' || tag === 'svg' || el.getAttribute('role') === 'img') { const r = el.getBoundingClientRect(), v = visibleRect(el, r); if (v) atoms.push({ el, owner, kind: 'icon', rects: [{ ...v, fa: r.width * r.height }] }); }
    if (frags.length && !isCtl) {
      const rects = frags.map((f) => { const v = visibleRect(el, f); return v && { ...v, fa: f.width * f.height }; }).filter(Boolean);
      if (rects.length) atoms.push({ el, owner, kind: 'text', rects });
    }
    // Painters: everything that puts pixels on screen (fight visibility + compactness). The battle canvas and its
    // containers, and surfaces, paint nothing of their own here.
    if (surfaces.has(el) || el.querySelector('canvas') || el.closest('[data-battle-canvas]') || tag === 'canvas') continue;
    const cs = getComputedStyle(el);
    const boxPaint = cs.backgroundImage !== 'none' || !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(cs.backgroundColor) || cs.boxShadow !== 'none' ||
      (cs.borderStyle !== 'none' && parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) > 0);
    if (boxPaint || isCtl || tag === 'img' || tag === 'svg') { const v = visibleRect(el); if (v) painters.push({ el, box: true, rects: [v] }); }
    else if (frags.length) { const rects = frags.map((f) => visibleRect(el, f)).filter(Boolean); if (rects.length) painters.push({ el, box: false, rects }); }
  }

  // ---------- OVERLAP ----------
  // Atoms covered by a sheet/dialog they are not part of are not on screen; skip them.
  const live = atoms.filter((a) => !okOverlap(a.el) && !behindLayer(a.el, hit(a.rects[0])));
  const seen = new Map();
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const A = live[i], B = live[j];
    if (A.owner === B.owner) continue;
    const textPair = A.kind === 'text' && B.kind === 'text';
    // Box atoms never collide with their own ancestors/descendants; text fragments are tight, so text-vs-text still counts.
    if (!textPair && (A.owner.contains(B.owner) || B.owner.contains(A.owner) || related(A.el, B.el))) continue;
    for (const ra of A.rects) for (const rb of B.rects) {
      const ix = Math.min(ra.r, rb.r) - Math.max(ra.l, rb.l), iy = Math.min(ra.b, rb.b) - Math.max(ra.t, rb.t);
      if (ix <= 1 || iy <= 1) continue;
      const frac = (ix * iy) / Math.min(ra.fa, rb.fa); // vs the FULL rects: a sliver at a scroll edge stays small
      const key = sel(A.owner) + '|' + sel(B.owner);
      if ((seen.get(key)?.frac ?? -1) >= frac) continue;
      seen.set(key, { A, B, ra, rb, ix, iy, frac });
    }
  }
  for (const { A, B, ra, rb, ix, iy, frac } of seen.values()) {
    const severity = frac >= 0.2 ? 'error' : frac >= 0.05 ? 'warn' : 'info';
    const toR = (v) => ({ x: Math.round(v.l), y: Math.round(v.t), w: Math.round(v.r - v.l), h: Math.round(v.b - v.t) });
    add('overlap', severity, `${A.kind} "${txt(A.el).slice(0, 30)}" overlaps ${B.kind} "${txt(B.el).slice(0, 30)}" by ${ix.toFixed(1)}x${iy.toFixed(1)} px (${Math.round(frac * 100)}% of the smaller)`, A.el,
      { other: { selector: sel(B.el), text: txt(B.el) }, rects: [toR(ra), toR(rb)] });
  }

  // ---------- CLIPPED TEXT + FONT SIZE + CONTRAST ----------
  const parseC = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  function effectiveBg(el) {
    const layers = [];
    for (let a = el; a; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.backgroundImage !== 'none') return null; // gradient or image: not computable from styles
      const c = parseC(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; }
      else if (a !== el && a.querySelector(':scope > canvas, :scope > * > canvas')) return null; // text drawn over the battle canvas
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg);
    return bg;
  }
  const opacityOf = (el) => { let o = 1; for (let a = el; a; a = a.parentElement) o *= Number(getComputedStyle(a).opacity); return o; };
  for (const { el, frags } of texts) {
    const cs = getComputedStyle(el);
    if (behindLayer(el, hit(box(frags[0])))) continue;
    // CLIPPED: a fragment past a clipping ancestor that does not scroll on that axis.
    let clipped = null;
    for (let a = el, sx = false, sy = false; a && a !== document.documentElement && !clipped; a = a.parentElement) {
      const ac = getComputedStyle(a);
      if (ac.overflowX !== 'visible' && !sx && !scrollsX(ac)) {
        const c = a.getBoundingClientRect();
        const f = frags.find((f) => f.right > c.right + 1 || f.left < c.left - 1);
        if (f) clipped = { a, ac, axis: 'x', f };
      }
      if (ac.overflowY !== 'visible' && !sy && !scrollsY(ac)) {
        const c = a.getBoundingClientRect();
        const f = frags.find((f) => f.bottom > c.bottom + 1 || f.top < c.top - 1);
        if (f && !clipped) clipped = { a, ac, axis: 'y', f };
      }
      sx ||= scrollsX(ac); sy ||= scrollsY(ac);
    }
    if (!clipped && cs.display !== 'inline' && (cs.overflowX !== 'visible') && el.scrollWidth > el.clientWidth + 1) clipped = { a: el, ac: cs, axis: 'x', f: frags[0] };
    if (clipped) {
      const ell = cs.textOverflow === 'ellipsis' || clipped.ac.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none' && cs.webkitLineClamp !== undefined && cs.webkitLineClamp !== '';
      add('clipped-text', ell ? 'info' : 'error', `${ell ? 'truncated with an ellipsis' : 'text cut off'} on the ${clipped.axis} axis by ${clipped.a === el ? 'its own box' : sel(clipped.a)}`, el,
        { rects: [rr(clipped.f), rr(clipped.a.getBoundingClientRect())] });
    } else if (cs.display !== 'inline' && cs.overflowX === 'visible' && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) {
      add('clipped-text', 'warn', `text spills ${el.scrollWidth - el.clientWidth} px out of its box`, el);
    }
    // Text showing inside the notch/status-bar inset or the home-indicator area (e.g. list content visible below the tab bar).
    const inset = frags.map((f) => visibleRect(el, f)).find((v) => v && ((opt.safeBottom > 0 && v.b > H - opt.safeBottom + 1) || (opt.safeTop > 0 && v.t < opt.safeTop - 1)));
    if (inset) add('offscreen', 'warn', `text visible inside the ${inset.b > H - opt.safeBottom + 1 ? `${opt.safeBottom} px home-indicator area` : `${opt.safeTop} px top safe area`}`, el,
      { rects: [{ x: Math.round(inset.l), y: Math.round(inset.t), w: Math.round(inset.r - inset.l), h: Math.round(inset.b - inset.t) }] });
    const fs = parseFloat(cs.fontSize);
    if (fs < opt.minFont) add('font-size', 'warn', `font-size ${fs}px < ${opt.minFont}px`, el);
    // CONTRAST (only where the background is computable from styles)
    const fg = parseC(cs.color), bg = effectiveBg(el);
    if (fg && bg) {
      const op = opacityOf(el), f = over({ ...fg, a: fg.a * op }, bg);
      const L1 = lum(f), L2 = lum(bg), ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const large = fs >= 24 || (fs >= 18.66 && Number(cs.fontWeight) >= 700), need = large ? 3 : 4.5;
      if (ratio < need) {
        const disabled = !!el.closest('[disabled],[aria-disabled=true]');
        add('contrast', disabled ? 'info' : ratio < need - 1.5 ? 'error' : 'warn', `contrast ${ratio.toFixed(2)}:1 < ${need}:1${disabled ? ' (disabled control)' : ''}`, el, { ratio: Math.round(ratio * 100) / 100 });
      }
    }
  }

  // ---------- OFFSCREEN / OCCLUDED / TOO SMALL (interactive elements) ----------
  for (const el of ctls) {
    const r = el.getBoundingClientRect();
    if (r.width < 0.5 || r.height < 0.5) continue;
    const v = visibleRect(el, r);
    const out_ = r.left < -1 || r.right > W + 1 || r.top < -1 || r.bottom > H + 1;
    if (out_ && !scrollable(el, r)) add('offscreen', 'error', `interactive element outside the ${W}x${H} viewport`, el);
    if (surfaces.has(el)) continue;
    if (v && !scrollable(el, r)) {
      if (r.top < opt.safeTop - 0.5) add('offscreen', 'warn', `top ${r.top.toFixed(0)} px is inside the ${opt.safeTop} px top safe area`, el);
      if (r.bottom > H - opt.safeBottom + 0.5) add('offscreen', 'warn', `bottom ${r.bottom.toFixed(0)} px is inside the ${opt.safeBottom} px home-indicator area`, el);
    }
    if (v && getComputedStyle(el).pointerEvents !== 'none') {
      const top = hit(v);
      if (top && !related(top, el) && !behindLayer(el, top) && !okOverlap(el)) {
        add('occluded', scrollable(el, r) ? 'info' : 'error', `centre covered by ${sel(top)} "${txt(top).slice(0, 30)}"${scrollable(el, r) ? ' (can scroll clear)' : ''}`, el, { rects: [rr(r), rr(top.getBoundingClientRect())] });
      }
    }
    if (opt.touch && v && (r.width < opt.minTap || r.height < opt.minTap) && el.getAttribute('type') !== 'range')
      add('tap-size', 'warn', `tap target ${r.width.toFixed(0)}x${r.height.toFixed(0)} < ${opt.minTap}x${opt.minTap}`, el);
  }

  // ---------- FIGHT VISIBILITY: nothing painted over the combatants ----------
  // Enemy bounds + ground line come from window.__skyFx (needs &gfx=<preset>, set in BASE_PARAMS); the crew has no getter in
  // today's build, so the crew zone is approximated (below).
  const fight = { source: null, battlePct: null, band: null, enemy: null };
  const bt = document.querySelector('[data-testid="battle"]');
  const bv = bt && vis(bt) ? visibleRect(bt) : null;
  if (bv) fight.battlePct = Math.round(((bv.b - bv.t) / H) * 1000) / 10;
  const cv = document.querySelector('[data-battle-canvas] canvas') ?? bt?.querySelector('canvas');
  if (cv && vis(cv) && !modals.length) {
    const cr = cv.getBoundingClientRect();
    let L = null;
    try { L = window.__skyFx?.state()?.layout ?? null; } catch {}
    if (L && L.H > 0 && L.enemy && Number.isFinite(L.ground)) {
      const k = cr.height / L.H, e = L.enemy;
      fight.source = '__skyFx';
      const g = cr.top + L.ground * k, eh = (e.y1 - e.y0) * k;
      fight.enemy = L.alive ? { l: cr.left + e.x0 * k, t: cr.top + e.y0 * k, r: cr.left + e.x1 * k, b: cr.top + e.y1 * k } : null;
      // shortcut: crew zone = left of the enemy, 0.75 x the enemy's height above the ground line; read real crew bounds once exposed.
      fight.band = { l: cr.left, t: g - 0.75 * eh, r: cr.left + e.x0 * k, b: g + 2 };
      // GR1 (Hunter: "stop the models from flying in the Air"): the enemy's layout box should end on the ground line.
      const gap = g - (cr.top + e.y1 * k);
      if (L.alive && Math.abs(gap) > 3) add('grounded', 'warn', `enemy box bottom is ${Math.round(Math.abs(gap))} px ${gap > 0 ? 'above' : 'below'} the ground line (GR1 allows 3) [__skyFx layout box; transparent art padding can fake this]`, null,
        { selector: '[data-battle-canvas] canvas', rects: [{ x: Math.round(fight.enemy.l), y: Math.round(fight.enemy.t), w: Math.round(fight.enemy.r - fight.enemy.l), h: Math.round(eh) }, { x: Math.round(cr.left), y: Math.round(g), w: Math.round(cr.width), h: 2 }] });
    } else {
      fight.source = 'canvas middle band (no __skyFx)';
      fight.band = { l: cr.left, t: cr.top + cr.height * 0.35, r: cr.right, b: cr.top + cr.height * 0.85 };
    }
    const toR = (v) => ({ x: Math.round(v.l), y: Math.round(v.t), w: Math.round(v.r - v.l), h: Math.round(v.b - v.t) });
    const flagged = [];
    for (const p of painters) {
      if (okOverlap(p.el) || flagged.some((f) => f.contains(p.el))) continue;
      const cross = (z) => z && p.rects.find((v) => Math.min(v.r, z.r) - Math.max(v.l, z.l) > 1 && Math.min(v.b, z.b) - Math.max(v.t, z.t) > 1);
      const onEnemy = cross(fight.enemy), onBand = onEnemy || cross(fight.band);
      if (!onBand) continue;
      flagged.push(p.el);
      const inSheet = !!p.el.closest(LAYER);
      add('fight-visibility', inSheet ? 'warn' : 'error', `${inSheet ? 'sheet ' : ''}${p.box ? 'box' : 'text'} covers ${onEnemy ? 'the enemy' : fight.source === '__skyFx' ? 'the crew zone (approx.)' : 'the canvas middle band'} [${fight.source}]`, p.el,
        { rects: [toR(onBand), toR(onEnemy ? fight.enemy : fight.band)] });
    }
    fight.band = toR(fight.band); if (fight.enemy) fight.enemy = toR(fight.enemy);
  }

  // ---------- COMPACTNESS ----------
  if (opt.touch) for (const el of scope.querySelectorAll('h1,h2,h3,header,[role=banner],[class*="banner"],[class*="header"],[class*="title"],[data-testid*="banner"],[data-testid*="plate"],[data-testid*="title"]')) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.height > opt.maxBanner * H) add('compact', 'warn', `header/banner is ${Math.round(r.height)} px = ${Math.round((r.height / H) * 100)}% of the viewport height (> ${opt.maxBanner * 100}%)`, el);
  }
  for (const el of scope.querySelectorAll('[data-testid*="row"],[role=listitem],li')) {
    if (!vis(el) || !visibleRect(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.height > opt.maxRow) add('compact', 'warn', `row is ${Math.round(r.height)} px tall (> ${opt.maxRow} px)`, el);
  }
  const panelFill = {};
  for (const panel of scope.querySelectorAll('[data-testid^="panel-"]')) {
    const pv = vis(panel) && visibleRect(panel);
    if (!pv) continue;
    // Coarse 8 px grid over the visible panel: a cell is content when any painter inside the panel (smaller than 90% of it) covers it.
    const G = 8, cols = Math.ceil((pv.r - pv.l) / G), rows = Math.ceil((pv.b - pv.t) / G), cells = new Uint8Array(cols * rows), parea = (pv.r - pv.l) * (pv.b - pv.t);
    for (const p of painters) {
      if (p.el === panel || !panel.contains(p.el)) continue;
      for (const v of p.rects) {
        if ((v.r - v.l) * (v.b - v.t) >= 0.9 * parea) continue;
        for (let y = Math.max(0, Math.floor((v.t - pv.t) / G)); y < Math.min(rows, Math.ceil((v.b - pv.t) / G)); y++)
          for (let x = Math.max(0, Math.floor((v.l - pv.l) / G)); x < Math.min(cols, Math.ceil((v.r - pv.l) / G)); x++) cells[y * cols + x] = 1;
      }
    }
    const fill = cells.reduce((a, c) => a + c, 0) / cells.length, id = panel.getAttribute('data-testid');
    panelFill[id] = Math.round(fill * 100);
    if (fill < opt.minFill) add('compact', 'warn', `${id}: only ${Math.round(fill * 100)}% of the visible panel holds content (< ${opt.minFill * 100}%)`, panel);
  }

  // ---------- EXPECTED test ids ----------
  for (const tid of opt.expect) {
    const all = [...document.querySelectorAll(`[data-testid="${tid}"]`)];
    const el = all.find(vis) ?? all[0];
    if (!el) { add('expected-visible', 'error', `expected [data-testid="${tid}"] is missing from the DOM`, null, { selector: `[data-testid="${tid}"]` }); continue; }
    const r = el.getBoundingClientRect();
    if (!vis(el)) add('expected-visible', 'error', `expected ${tid} is in the DOM but hidden`, el);
    else if (r.width < 1 || r.height < 1) add('expected-visible', 'error', `expected ${tid} has a zero-size rect`, el);
    else if (!visibleRect(el, r) && !scrollable(el, r)) add('expected-visible', 'error', `expected ${tid} is outside the viewport / clipped away`, el);
    else {
      const v = visibleRect(el, r), top = v && hit(v);
      if (top && !related(top, el) && getComputedStyle(el).pointerEvents !== 'none' && !behindLayer(el, top)) add('expected-visible', 'warn', `expected ${tid} is covered at its centre by ${sel(top)}`, el);
    }
  }

  // ---------- MISSING ASSETS (images here; CSS backgrounds + loader failures are matched in Node) ----------
  for (const img of document.images) if (img.complete && img.naturalWidth === 0 && (img.currentSrc || img.getAttribute('src'))) add('missing-asset', 'error', `image failed to load: ${img.currentSrc || img.getAttribute('src')}`, img);
  const bgUrls = [];
  for (const el of document.querySelectorAll('*')) {
    const bi = getComputedStyle(el).backgroundImage;
    if (bi && bi !== 'none' && bi.includes('url(')) for (const m of bi.matchAll(/url\("?([^")]+)"?\)/g)) bgUrls.push({ url: m[1], selector: sel(el) });
  }
  let hookFailed = [];
  try { hookFailed = window.__sky?.assets?.().failed ?? []; } catch {}
  const canvases = [...document.querySelectorAll('canvas')].filter(vis).map((c) => ({ selector: sel(c), ...rr(c.getBoundingClientRect()) })).filter((c) => c.w > 20 && c.h > 20);
  return { findings: out, bgUrls, hookFailed, canvases, fight, panelFill, counts: { atoms: atoms.length, texts: texts.length, ctls: ctls.length } };
}

/** Rects of every visible text/control/icon element, keyed by a stable path; elements under an endless animation are skipped. */
export function layoutSnapshot() {
  const moving = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations === Infinity).map((a) => a.effect?.target).filter(Boolean);
  const snap = {}, count = {};
  for (const el of document.body.querySelectorAll('button,a,input,select,textarea,img,svg,[data-testid],h1,h2,h3,p,span,li,label')) {
    if (el.closest('svg') && el.closest('svg') !== el) continue;
    if (!(el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : el.getClientRects().length)) continue;
    if (moving.some((m) => m.contains(el))) continue;
    let key = el.tagName.toLowerCase();
    for (let e = el; e && e !== document.body; e = e.parentElement) { const t = e.getAttribute('data-testid'); if (t) { key = `[data-testid="${t}"]${e === el ? '' : ' ' + key}`; break; } }
    count[key] = (count[key] ?? 0) + 1;
    const r = el.getBoundingClientRect();
    snap[`${key}#${count[key]}`] = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  }
  return snap;
}

/** Draw labelled boxes for findings over the live page (removed again after the annotated screenshot). */
export function annotate(boxes) {
  const layer = document.createElement('div');
  layer.id = '__vqa_annot';
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  for (const b of boxes) {
    const d = document.createElement('div');
    d.style.cssText = `position:absolute;left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;outline:2px solid ${b.color};background:${b.color}22;box-sizing:border-box`;
    if (b.label) {
      const l = document.createElement('span');
      l.textContent = b.label;
      l.style.cssText = `position:absolute;left:0;top:-14px;font:bold 11px/13px system-ui,sans-serif;color:#fff;background:${b.color};padding:0 3px;white-space:nowrap`;
      d.append(l);
    }
    layer.append(d);
  }
  document.documentElement.append(layer);
}
