/* =====================================================================
   SPLIT - Clock Design Library
   Deterministic combination engine: 40 palettes x 6 templates x 8 surfaces
   x 14 local font stacks = 26,880 generated clock designs. Search,
   categories, favorites, virtualized previews, customization, import and
   export. Applies designs to the main split-flap clock through the
   existing SplitClock.applyClockDesign host API.
   ===================================================================== */
(function () {
  'use strict';

  const FAV_KEY = 'flipclock.designs.favs.v1';
  const SAVED_KEY = 'flipclock.designs.saved.v1';

  const PALETTES = [
    /* classic */
    { name: 'Midnight Brass', cat: 'classic', theme: 'dark', bg: '#0a0c12', card: '#1c1f2a', digit: '#f5e9d2', accent: '#e5a95c', tags: 'classic amber warm brass dark' },
    { name: 'Library Oak', cat: 'classic', theme: 'light', bg: '#eadfcd', card: '#2b2118', digit: '#f6ead6', accent: '#b98348', tags: 'classic wood oak warm light' },
    { name: 'Noir Ivory', cat: 'classic', theme: 'dark', bg: '#0d0d10', card: '#222226', digit: '#f4f1e8', accent: '#d8c7a3', tags: 'classic noir ivory monochrome' },
    { name: 'Heritage Navy', cat: 'classic', theme: 'dark', bg: '#0a1220', card: '#17233a', digit: '#eef3ff', accent: '#d9a441', tags: 'classic navy blue gold' },
    /* modern */
    { name: 'Studio Slate', cat: 'modern', theme: 'dark', bg: '#10141b', card: '#202836', digit: '#f1f5ff', accent: '#5ea8ff', tags: 'modern slate blue cool' },
    { name: 'Copper Dusk', cat: 'modern', theme: 'dark', bg: '#140f0f', card: '#2a1e1e', digit: '#ffe9df', accent: '#ff8a5c', tags: 'modern copper sunset warm' },
    { name: 'Graphite Mint', cat: 'modern', theme: 'dark', bg: '#0d1212', card: '#1b2626', digit: '#eafff7', accent: '#4fe0b0', tags: 'modern graphite mint green' },
    { name: 'Cobalt Paper', cat: 'modern', theme: 'light', bg: '#eef1f6', card: '#182234', digit: '#f5f8ff', accent: '#2e6bff', tags: 'modern cobalt paper blue light' },
    /* minimal */
    { name: 'Paper Mono', cat: 'minimal', theme: 'light', bg: '#f4f2ed', card: '#161616', digit: '#fafafa', accent: '#c7a76a', tags: 'minimal mono paper clean light' },
    { name: 'Soft Stone', cat: 'minimal', theme: 'light', bg: '#e8e6e1', card: '#2c2c2c', digit: '#f6f6f4', accent: '#8a7a63', tags: 'minimal stone neutral light' },
    { name: 'Cloud Ink', cat: 'minimal', theme: 'light', bg: '#f7f8fa', card: '#111827', digit: '#f9fafb', accent: '#6b7280', tags: 'minimal cloud ink soft light' },
    { name: 'Charcoal Chalk', cat: 'minimal', theme: 'dark', bg: '#101010', card: '#1c1c1c', digit: '#f5f5f5', accent: '#d4d4d8', tags: 'minimal charcoal chalk dark' },
    /* retro */
    { name: 'Cassette Amber', cat: 'retro', theme: 'dark', bg: '#1a120b', card: '#3a2a18', digit: '#ffd9a0', accent: '#ff9f45', tags: 'retro cassette amber vintage' },
    { name: 'Diner Teal', cat: 'retro', theme: 'dark', bg: '#0b1b1c', card: '#123638', digit: '#eafffb', accent: '#ff6b6b', tags: 'retro diner teal vintage' },
    { name: 'Arcade Cherry', cat: 'retro', theme: 'dark', bg: '#1b0a10', card: '#3a1220', digit: '#ffe3ea', accent: '#ff4d7a', tags: 'retro arcade cherry pink' },
    { name: 'Vintage Cream', cat: 'retro', theme: 'light', bg: '#f2e6c9', card: '#8a2f1d', digit: '#fff4d8', accent: '#f2a541', tags: 'retro vintage cream red light' },
    /* neon */
    { name: 'Cyber Magenta', cat: 'neon', theme: 'dark', bg: '#0a0614', card: '#1a0f2e', digit: '#f8e9ff', accent: '#ff4dd2', tags: 'neon cyber magenta pink' },
    { name: 'Laser Lime', cat: 'neon', theme: 'dark', bg: '#060d08', card: '#0e2414', digit: '#eafff0', accent: '#7dff5c', tags: 'neon laser lime green' },
    { name: 'Synth Cyan', cat: 'neon', theme: 'dark', bg: '#050c14', card: '#0d2233', digit: '#e6fbff', accent: '#2fe6ff', tags: 'neon synth cyan blue' },
    { name: 'Ultraviolet', cat: 'neon', theme: 'dark', bg: '#0b0718', card: '#1d1440', digit: '#f0e9ff', accent: '#a66bff', tags: 'neon ultraviolet purple violet' },
    /* nature */
    { name: 'Forest Canopy', cat: 'nature', theme: 'dark', bg: '#08120c', card: '#15271c', digit: '#effbf1', accent: '#7fd89a', tags: 'nature forest green leaf' },
    { name: 'Ocean Deep', cat: 'nature', theme: 'dark', bg: '#06121c', card: '#0f2637', digit: '#eaf7ff', accent: '#4fc3f7', tags: 'nature ocean sea blue' },
    { name: 'Desert Dune', cat: 'nature', theme: 'dark', bg: '#1a120c', card: '#33251a', digit: '#ffeeda', accent: '#e8a45d', tags: 'nature desert sand warm' },
    { name: 'Moss Stone', cat: 'nature', theme: 'dark', bg: '#0f130d', card: '#1e271a', digit: '#f3f8ea', accent: '#a8c66c', tags: 'nature moss stone green' },
    /* luxury */
    { name: 'Onyx Gold', cat: 'luxury', theme: 'dark', bg: '#080808', card: '#1a1814', digit: '#fff2cc', accent: '#e6b85c', tags: 'luxury onyx gold elegant' },
    { name: 'Royal Plum', cat: 'luxury', theme: 'dark', bg: '#100818', card: '#241433', digit: '#f7e9ff', accent: '#c9a44c', tags: 'luxury royal plum purple gold' },
    { name: 'Emerald Vault', cat: 'luxury', theme: 'dark', bg: '#06110e', card: '#0f2620', digit: '#eafff5', accent: '#59d6a5', tags: 'luxury emerald vault green' },
    { name: 'Rose Copper', cat: 'luxury', theme: 'dark', bg: '#150d0d', card: '#2c1b1a', digit: '#ffece8', accent: '#e89c86', tags: 'luxury rose copper pink' },
    /* glass */
    { name: 'Frosted Sky', cat: 'glass', theme: 'dark', bg: '#0b1524', card: '#1b2c47', digit: '#f4f9ff', accent: '#7cc4ff', tags: 'glass frosted sky blue' },
    { name: 'Smoked Prism', cat: 'glass', theme: 'dark', bg: '#0b0d12', card: '#1f2430', digit: '#f5f7ff', accent: '#b48cff', tags: 'glass smoked prism purple' },
    { name: 'Milk Glass', cat: 'glass', theme: 'light', bg: '#e9eef5', card: '#f7f9fc', digit: '#1b2430', accent: '#4f8cff', tags: 'glass milk white light blue' },
    { name: 'Sea Glass', cat: 'glass', theme: 'dark', bg: '#081414', card: '#123030', digit: '#e9fffb', accent: '#5fe0cf', tags: 'glass sea teal aqua' },
    /* light */
    { name: 'Daybreak', cat: 'light', theme: 'light', bg: '#f6efe4', card: '#2b3442', digit: '#fdf6ea', accent: '#ff8b4a', tags: 'light daybreak sunrise warm' },
    { name: 'Polar Paper', cat: 'light', theme: 'light', bg: '#f2f7fb', card: '#1f3147', digit: '#f7fbff', accent: '#3b82f6', tags: 'light polar paper blue' },
    { name: 'Linen Blush', cat: 'light', theme: 'light', bg: '#f7efef', card: '#3a2a2e', digit: '#fff3f3', accent: '#e56b8a', tags: 'light linen blush pink rose' },
    { name: 'Meadow Morning', cat: 'light', theme: 'light', bg: '#f1f6ec', card: '#2a3a24', digit: '#f5faef', accent: '#79a648', tags: 'light meadow morning green' },
    /* dark */
    { name: 'Obsidian', cat: 'dark', theme: 'dark', bg: '#08090c', card: '#16191f', digit: '#f3f5f9', accent: '#9aa7bd', tags: 'dark obsidian black steel' },
    { name: 'Night Drive', cat: 'dark', theme: 'dark', bg: '#070b12', card: '#121a28', digit: '#eef4ff', accent: '#ff6a3d', tags: 'dark night drive orange' },
    { name: 'Deep Umber', cat: 'dark', theme: 'dark', bg: '#110d0a', card: '#241b14', digit: '#fff1dd', accent: '#d19a5c', tags: 'dark umber brown warm' },
    { name: 'Silent Storm', cat: 'dark', theme: 'dark', bg: '#0b0e13', card: '#1a202b', digit: '#eef1f7', accent: '#8fb4ff', tags: 'dark silent storm blue grey' },
  ];

  const STYLES = [
    { id: 'classic', label: 'Classic Flip', short: 'Classic' },
    { id: 'solari', label: 'Solari Departure', short: 'Solari' },
    { id: 'minimal', label: 'Minimal Panel', short: 'Minimal' },
    { id: 'brass', label: 'Retro Brass', short: 'Brass' },
    { id: 'steel', label: 'Brushed Steel', short: 'Steel' },
    { id: 'glass', label: 'Liquid Glass', short: 'Glass' },
  ];

  const SURFACES = [
    { id: 'matte', label: 'Matte' },
    { id: 'gloss', label: 'Gloss' },
    { id: 'frost', label: 'Frost' },
    { id: 'outline', label: 'Outline' },
    { id: 'velvet', label: 'Velvet' },
    { id: 'chrome', label: 'Chrome' },
    { id: 'flat', label: 'Flat' },
    { id: 'neon', label: 'Neon' },
  ];

  const FONTS = [
    { label: 'Segoe UI', css: '"Segoe UI", "Helvetica Neue", Arial, sans-serif' },
    { label: 'Georgia', css: 'Georgia, "Times New Roman", serif' },
    { label: 'Consolas', css: 'Consolas, "Cascadia Mono", "Courier New", monospace' },
    { label: 'Bahnschrift', css: '"Bahnschrift", "DIN Alternate", "Arial Narrow", sans-serif' },
    { label: 'Trebuchet', css: '"Trebuchet MS", "Segoe UI", sans-serif' },
    { label: 'Impact', css: 'Impact, "Arial Black", sans-serif' },
    { label: 'Palatino', css: '"Palatino Linotype", "Book Antiqua", Palatino, serif' },
    { label: 'Cambria', css: 'Cambria, Georgia, serif' },
    { label: 'Franklin Gothic', css: '"Franklin Gothic Medium", "Arial Narrow", Arial, sans-serif' },
    { label: 'Courier', css: '"Courier New", Courier, monospace' },
    { label: 'Verdana', css: 'Verdana, Geneva, sans-serif' },
    { label: 'Tahoma', css: 'Tahoma, "Segoe UI", sans-serif' },
    { label: 'Arial Black', css: '"Arial Black", "Segoe UI Black", sans-serif' },
    { label: 'Rockwell', css: 'Rockwell, "Roboto Slab", Georgia, serif' },
  ];

  const WEIGHTS = [500, 600, 700, 800, 900];
  const RADII = [4, 8, 12, 16, 22, 28, 34];
  const GLOWS = ['none', 'soft', 'strong', 'accent', 'crisp'];
  const TRACKINGS = ['-0.04em', '-0.02em', '0em', '0.02em', '0.05em'];

  const CATS = [
    { id: 'all', label: 'All' },
    { id: 'classic', label: 'Classic' },
    { id: 'modern', label: 'Modern' },
    { id: 'minimal', label: 'Minimal' },
    { id: 'retro', label: 'Retro' },
    { id: 'neon', label: 'Neon' },
    { id: 'nature', label: 'Nature' },
    { id: 'luxury', label: 'Luxury' },
    { id: 'glass', label: 'Glass' },
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
  ];

  const P_N = PALETTES.length, S_N = STYLES.length, U_N = SURFACES.length, F_N = FONTS.length;
  const GEN_COUNT = P_N * S_N * U_N * F_N; /* 26,880 */
  const PAGE = 60;

  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function toast(msg) {
    const SC = window.SplitClock;
    if (SC && typeof SC.showToast === 'function') {
      try { SC.showToast(msg); return; } catch (e) { /* ignore */ }
    }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function hexOk(v) { return /^#[0-9a-f]{6}$/i.test(String(v || '')); }
  function normHex(v, fallback) { return hexOk(v) ? String(v).toLowerCase() : fallback; }
  function hexRgb(hex) {
    const h = normHex(hex, '#000000').slice(1);
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
  }
  function rgba(hex, a) {
    const c = hexRgb(hex);
    return 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + a + ')';
  }
  function luminance(hex) {
    const c = hexRgb(hex);
    return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
  }
  function themeFor(bg) { return luminance(bg) > 0.56 ? 'light' : 'dark'; }

  function glowCss(design) {
    const accent = normHex(design && design.accent, '#e5a95c');
    const mode = design && design.glowCss ? String(design.glowCss) : String((design && design.glow) || 'none');
    if (mode === 'soft') return '0 2px 10px ' + rgba(accent, 0.38);
    if (mode === 'strong') return '0 0 22px ' + rgba(accent, 0.62) + ', 0 2px 4px rgba(0,0,0,0.35)';
    if (mode === 'accent') return '0 0 16px ' + rgba(accent, 0.85);
    if (mode === 'crisp') return '0 1px 0 rgba(0,0,0,0.5), 0 0 1px rgba(255,255,255,0.35)';
    if (mode === 'none' || mode === '') return 'none';
    return mode; /* imported raw text-shadow */
  }

  function hashInt(a, b, c, d) {
    let h = (a * 73856093) ^ (b * 19349663) ^ (c * 83492791) ^ (d * 2971215073);
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    h = Math.imul(h ^ (h >>> 13), 3266489917);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function decodeIndex(idx) {
    const f = idx % F_N;
    let t = Math.floor(idx / F_N);
    const u = t % U_N;
    t = Math.floor(t / U_N);
    const s = t % S_N;
    const p = Math.floor(t / S_N);
    const pal = PALETTES[p], st = STYLES[s], sf = SURFACES[u], ft = FONTS[f];
    if (!pal || !st || !sf || !ft) return null;
    const h = hashInt(p, s, u, f);
    return {
      id: 'g:' + idx,
      index: idx,
      name: pal.name + ' ' + st.short + ' - ' + sf.label + ' - ' + ft.label,
      theme: pal.theme,
      style: st.id,
      surface: sf.id,
      bgColor: pal.bg,
      cardColor: pal.card,
      digitColor: pal.digit,
      accent: pal.accent,
      font: ft.css,
      fontLabel: ft.label,
      weight: WEIGHTS[h % WEIGHTS.length],
      radius: RADII[Math.floor(h / 7) % RADII.length],
      glow: GLOWS[Math.floor(h / 41) % GLOWS.length],
      tracking: TRACKINGS[Math.floor(h / 211) % TRACKINGS.length],
      category: pal.cat,
      tags: pal.tags + ' ' + st.label + ' ' + sf.label + ' ' + ft.label,
    };
  }

  function encodeParts(p, s, u, f) { return ((p * S_N + s) * U_N + u) * F_N + f; }

  function findPaletteByName(name) {
    const i = PALETTES.findIndex((x) => x.name === name);
    return i < 0 ? 0 : i;
  }
  function findStyleId(id) { const i = STYLES.findIndex((x) => x.id === id); return i < 0 ? 0 : i; }
  function findSurfaceId(id) { const i = SURFACES.findIndex((x) => x.id === id); return i < 0 ? 0 : i; }
  function findFontCss(css) {
    const i = FONTS.findIndex((x) => x.css === css);
    return i < 0 ? 0 : i;
  }

  function catalogStats() {
    const byCat = {};
    CATS.forEach((c) => { byCat[c.id] = 0; });
    for (let i = 0; i < GEN_COUNT; i++) {
      const p = Math.floor(i / (S_N * U_N * F_N));
      byCat[PALETTES[p].cat] += 1;
      byCat.all += 1;
    }
    return byCat;
  }

  /* State */
  let initialized = false;
  let favs = new Set();
  let saved = [];
  let query = '';
  let category = 'all';
  let favOnly = false;
  let limit = PAGE;
  let filteredCache = null;
  let appliedId = '';
  let dsCustom = null;
  let dsCustomSourceId = '';
  let dsCustomDirty = false;
  let searchTimer = 0;

  const els = {};

  function loadStores() {
    try {
      const f = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
      favs = new Set(Array.isArray(f) ? f.filter((x) => typeof x === 'string') : []);
    } catch (e) { favs = new Set(); }
    try {
      const s = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
      saved = Array.isArray(s) ? s.filter((d) => d && typeof d === 'object' && d.id) : [];
    } catch (e) { saved = []; }
  }
  function saveFavs() { try { localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(favs))); } catch (e) { /* ignore */ } }
  function saveSaved() { try { localStorage.setItem(SAVED_KEY, JSON.stringify(saved)); } catch (e) { /* ignore */ } }

  function getDesignById(id) {
    if (!id) return null;
    const s = String(id);
    const savedHit = saved.find((d) => d.id === s);
    if (savedHit) return normalizeSaved(savedHit);
    if (s.indexOf('g:') === 0) {
      const idx = Number(s.slice(2));
      if (Number.isFinite(idx) && idx >= 0 && idx < GEN_COUNT) return decodeIndex(idx);
    }
    return null;
  }

  function normalizeSaved(d) {
    const bg = normHex(d.bgColor, '#10141b');
    const out = {
      id: String(d.id || ''),
      name: String(d.name || 'Custom Design').slice(0, 80),
      theme: d.theme === 'light' || d.theme === 'dark' ? d.theme : themeFor(bg),
      style: STYLES.some((s) => s.id === d.style) ? d.style : 'classic',
      surface: SURFACES.some((s) => s.id === d.surface) ? d.surface : 'matte',
      bgColor: bg,
      cardColor: normHex(d.cardColor, '#202836'),
      digitColor: normHex(d.digitColor, '#f5f9ff'),
      accent: normHex(d.accent, '#e5a95c'),
      font: typeof d.font === 'string' && d.font ? d.font.slice(0, 200) : FONTS[0].css,
      weight: Number.isFinite(Number(d.weight)) ? clamp(Math.round(Number(d.weight)), 300, 900) : 700,
      radius: Number.isFinite(Number(d.radius)) ? clamp(Math.round(Number(d.radius)), 0, 48) : 12,
      glow: typeof d.glow === 'string' ? d.glow.slice(0, 160) : 'none',
      tracking: typeof d.tracking === 'string' ? d.tracking.slice(0, 24) : '-0.02em',
      category: 'saved',
      tags: 'custom saved imported ' + String(d.name || '') + ' ' + String(d.style || '') + ' ' + String(d.fontLabel || ''),
    };
    if (typeof d.glowCss === 'string' && d.glowCss) out.glowCss = d.glowCss.slice(0, 160);
    if (d.fontLabel) out.fontLabel = String(d.fontLabel).slice(0, 60);
    return out;
  }

  function persistableDesign(d) {
    return {
      id: d.id, name: d.name, theme: d.theme, style: d.style, surface: d.surface,
      bgColor: d.bgColor, cardColor: d.cardColor, digitColor: d.digitColor, accent: d.accent,
      font: d.font, fontLabel: d.fontLabel || '', weight: d.weight, radius: d.radius,
      glow: d.glow, tracking: d.tracking,
    };
  }

  /* Filtering / matching */
  function haystackFor(d) {
    if (d._hay) return d._hay;
    const hay = [d.name, d.category, d.theme, d.style, d.surface, d.fontLabel || '', d.tags || '', d.bgColor, d.cardColor, d.digitColor, d.accent]
      .join(' ').toLowerCase();
    try { Object.defineProperty(d, '_hay', { value: hay, enumerable: false, configurable: true }); } catch (e) { /* ignore */ }
    return hay;
  }

  function filterDesigns() {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const out = [];
    for (let i = 0; i < saved.length; i++) {
      const d = normalizeSaved(saved[i]);
      if (category !== 'all' && d.category !== category) continue;
      if (favOnly && !favs.has(d.id)) continue;
      if (tokens.length) {
        const h = haystackFor(d);
        if (!tokens.every((t) => h.indexOf(t) >= 0)) continue;
      }
      out.push(d);
    }
    if (category !== 'saved') {
      for (let i = 0; i < GEN_COUNT; i++) {
        if (category !== 'all') {
          const p = Math.floor(i / (S_N * U_N * F_N));
          if (PALETTES[p].cat !== category) continue;
        }
        const id = 'g:' + i;
        if (favOnly && !favs.has(id)) continue;
        if (tokens.length) {
          const d = decodeIndex(i);
          const h = haystackFor(d);
          if (!tokens.every((t) => h.indexOf(t) >= 0)) continue;
          out.push(d);
        } else {
          out.push(i); /* decoded lazily when rendered */
        }
      }
    }
    return out;
  }

  function pickDesign(entry) {
    if (entry == null) return null;
    if (typeof entry === 'number') return decodeIndex(entry);
    return entry;
  }

  function recomputeFilter() {
    filteredCache = filterDesigns();
  }

  function currentFiltered() {
    if (!filteredCache) recomputeFilter();
    return filteredCache;
  }

  /* Preview helpers */
  function applyPreviewVars(el, d) {
    if (!el || !d) return;
    el.style.setProperty('--ds-bg', d.bgColor);
    el.style.setProperty('--ds-card', d.cardColor);
    el.style.setProperty('--ds-digit', d.digitColor);
    el.style.setProperty('--ds-accent', d.accent);
    el.style.setProperty('--ds-radius', clamp(Number(d.radius) || 0, 0, 48) + 'px');
    el.style.setProperty('--ds-glow', glowCss(d));
    el.style.setProperty('--ds-tracking', d.tracking || '-0.02em');
    el.style.setProperty('--ds-weight', String(d.weight || 700));
    el.style.setProperty('--ds-font', d.font || FONTS[0].css);
  }

  function miniMarkup() {
    return '<div class="ds-mini">' +
      '<span class="ds-mini-card">10</span>' +
      '<span class="ds-mini-colon">:</span>' +
      '<span class="ds-mini-card">35</span>' +
      '</div>' +
      '<div class="ds-mini-date">SPLIT CLOCK</div>';
  }

  function applyDesign(d, opts) {
    const SC = window.SplitClock;
    if (!SC || typeof SC.applyClockDesign !== 'function') {
      toast('Clock host is not ready');
      return false;
    }
    if (!d) return false;
    const bg = normHex(d.bgColor, '#10141b');
    const payloadId = dsCustomDirty ? ('custom:' + Date.now().toString(36)) : String(d.id || '');
    const payload = {
      id: payloadId,
      name: String(d.name || 'Custom Design').slice(0, 80),
      theme: d.theme === 'light' || d.theme === 'dark' ? d.theme : themeFor(bg),
      style: STYLES.some((s) => s.id === d.style) ? d.style : 'classic',
      bgColor: bg,
      cardColor: normHex(d.cardColor, '#202836'),
      digitColor: normHex(d.digitColor, '#f5f9ff'),
      accent: normHex(d.accent, '#e5a95c'),
      font: d.font || FONTS[0].css,
      weight: String(d.weight || 700),
      radius: clamp(Number(d.radius) || 0, 0, 48),
      glow: glowCss(d),
      tracking: d.tracking || '-0.02em',
    };
    SC.applyClockDesign(payload);
    appliedId = payload.id;
    if (SC.getClockDesign) {
      const cur = SC.getClockDesign();
      if (cur && typeof cur.id === 'string') appliedId = cur.id;
    }
    if (!opts || opts.toast !== false) toast('Applied "' + payload.name + '" to the flip clock');
    renderActiveBar();
    markAppliedCards();
    return true;
  }

  /* Rendering */
  function renderActiveBar() {
    if (!els.activeBar) return;
    const SC = window.SplitClock;
    const cur = SC && typeof SC.getClockDesign === 'function' ? SC.getClockDesign() : null;
    if (!cur) { els.activeBar.innerHTML = '<span>Clock host is not ready.</span>'; return; }
    const custom = !!cur.id;
    const accent = normHex(cur.accent, '#e5a95c');
    els.activeBar.innerHTML =
      '<span class="ds-active-swatch" style="background:linear-gradient(135deg,' + esc(cur.cardColor) + ' 0%,' + esc(cur.digitColor) + ' 58%,' + esc(accent) + ' 100%);"></span>' +
      '<span>Active on flip clock: <strong>' + esc(cur.name || 'Default Studio') + '</strong>' +
      (custom ? ' <span class="wg-chip is-accent">' + esc(String(cur.id).indexOf('g:') === 0 ? 'Library design' : String(cur.id).indexOf('saved:') === 0 ? 'My design' : String(cur.id).indexOf('custom:') === 0 ? 'Custom' : 'Saved') + '</span>' : ' <span class="wg-chip">Default</span>') + '</span>' +
      '<span style="flex:1"></span>' +
      '<span style="opacity:.8">' + esc(String(cur.style || '').toUpperCase()) + ' - ' + esc(cur.theme || 'dark') + ' theme</span>';
    if (!appliedId) appliedId = cur.id || '';
  }

  function markAppliedCards() {
    if (!els.grid) return;
    Array.prototype.forEach.call(els.grid.querySelectorAll('.ds-card'), (card) => {
      card.classList.toggle('is-applied', Boolean(appliedId) && card.dataset.dsId === appliedId);
    });
  }

  function makePreview(d, extraClass) {
    const prev = document.createElement('div');
    prev.className = 'ds-preview ds-surf-' + (d.surface || 'matte') + (extraClass ? ' ' + extraClass : '');
    applyPreviewVars(prev, d);
    prev.innerHTML = miniMarkup();
    return prev;
  }

  function buildCard(d) {
    const card = document.createElement('article');
    card.className = 'ds-card' + (appliedId && d.id === appliedId ? ' is-applied' : '') + (favs.has(d.id) ? ' is-favorite' : '');
    card.dataset.dsId = d.id;

    card.appendChild(makePreview(d, ''));

    const overlay = document.createElement('div');
    overlay.className = 'ds-card-overlay';
    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    favBtn.className = 'ds-icon-btn ds-fav-btn';
    favBtn.dataset.dsFav = '1';
    favBtn.title = favs.has(d.id) ? 'Remove from favorites' : 'Add to favorites';
    favBtn.setAttribute('aria-label', favBtn.title);
    favBtn.setAttribute('aria-pressed', favs.has(d.id) ? 'true' : 'false');
    favBtn.innerHTML = '<svg class="icon icon-xs"><use href="#i-star"/></svg>';
    overlay.appendChild(favBtn);
    card.appendChild(overlay);

    const meta = document.createElement('div');
    meta.className = 'ds-card-meta';
    const nm = document.createElement('div');
    nm.className = 'ds-card-name';
    nm.textContent = d.name;
    const sub = document.createElement('div');
    sub.className = 'ds-card-sub';
    sub.textContent = (d.category === 'saved' ? 'My design' : (CATS.find((c) => c.id === d.category) || { label: d.category }).label) +
      ' - ' + d.style + ' - ' + (d.fontLabel || 'Custom font');
    meta.appendChild(nm); meta.appendChild(sub);
    card.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'ds-card-actions';
    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'wg-btn is-sm is-primary ds-apply-btn';
    applyBtn.dataset.dsApply = '1';
    applyBtn.textContent = 'Apply';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'wg-btn is-sm';
    editBtn.dataset.dsEdit = '1';
    editBtn.textContent = 'Customize';
    actions.appendChild(applyBtn); actions.appendChild(editBtn);
    card.appendChild(actions);
    return card;
  }

  function updateInfo() {
    const list = currentFiltered();
    const shown = Math.min(limit, list.length);
    const totalFav = favs.size;
    if (els.countChip) {
      els.countChip.textContent = GEN_COUNT.toLocaleString() + ' designs' + (saved.length ? ' + ' + saved.length + ' custom' : '') + (totalFav ? ' - ' + totalFav + ' favs' : '');
    }
    if (els.resultInfo) {
      els.resultInfo.textContent = 'Showing ' + shown.toLocaleString() + ' of ' + list.length.toLocaleString() + ' matching designs';
    }
    if (els.empty) els.empty.hidden = list.length > 0;
    if (els.loadMore) {
      els.loadMore.hidden = shown >= list.length;
      els.loadMore.textContent = 'Load more designs (' + Math.max(0, list.length - shown).toLocaleString() + ' left)';
    }
    if (els.favToggle) {
      els.favToggle.classList.toggle('is-on', favOnly);
      els.favToggle.setAttribute('aria-pressed', favOnly ? 'true' : 'false');
    }
  }

  function appendCards(from, to) {
    const list = currentFiltered();
    const end = Math.min(to, list.length, limit);
    if (end <= from) return;
    const frag = document.createDocumentFragment();
    for (let i = from; i < end; i++) {
      const d = pickDesign(list[i]);
      if (d) frag.appendChild(buildCard(d));
    }
    els.grid.appendChild(frag);
  }

  function renderGrid(resetScroll) {
    if (!els.grid) return;
    recomputeFilter();
    els.grid.innerHTML = '';
    appendCards(0, limit);
    updateInfo();
    if (resetScroll && els.grid.scrollIntoView) {
      try { els.grid.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* ignore */ }
    }
  }

  function loadMore() {
    const list = currentFiltered();
    const from = els.grid.children.length;
    limit = Math.min(list.length, from + PAGE);
    appendCards(from, limit);
    updateInfo();
  }

  function renderCats() {
    if (!els.cats) return;
    const stats = catalogStats();
    els.cats.innerHTML = '';
    CATS.forEach((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ds-cat-btn' + (category === c.id ? ' is-active' : '');
      b.dataset.dsCat = c.id;
      b.textContent = c.label;
      b.title = (stats[c.id] || 0).toLocaleString() + ' designs';
      els.cats.appendChild(b);
    });
  }

  function designFromSettings(cur) {
    if (!cur) return null;
    const rawGlow = String(cur.glow || '');
    const isCss = rawGlow && (rawGlow.indexOf('px') >= 0 || rawGlow.indexOf(',') >= 0);
    return normalizeSaved({
      id: cur.id || '',
      name: cur.name || 'Custom Design',
      style: cur.style,
      surface: 'matte',
      bgColor: cur.bgColor, cardColor: cur.cardColor, digitColor: cur.digitColor,
      accent: cur.accent || cur.digitColor,
      font: cur.font || FONTS[0].css,
      fontLabel: (FONTS.find((f) => f.css === cur.font) || { label: 'Custom font' }).label,
      weight: Number(cur.weight) || 700,
      radius: Number(cur.radius) || 0,
      glow: isCss ? 'none' : (rawGlow || 'none'),
      glowCss: isCss ? rawGlow : '',
      tracking: cur.tracking || '-0.02em',
    });
  }

  function renderCustomizer() {
    if (!els.customizer) return;
    if (!dsCustom) {
      const SC = window.SplitClock;
      const cur = SC && typeof SC.getClockDesign === 'function' ? SC.getClockDesign() : null;
      const base = cur && cur.id && getDesignById(cur.id);
      if (base) selectDesign(base, true);
      else if (cur && cur.id) {
        const d = designFromSettings(cur);
        dsCustom = { design: d };
        dsCustomSourceId = d.id;
        dsCustomDirty = false;
      } else {
        const d = decodeIndex(encodeParts(findPaletteByName('Midnight Brass'), findStyleId('classic'), findSurfaceId('matte'), 0));
        dsCustom = { design: Object.assign({}, d) };
        dsCustomSourceId = d.id;
        dsCustomDirty = false;
      }
    }
    const d = dsCustom.design;
    const styleOpts = STYLES.map((s) => '<option value="' + s.id + '"' + (d.style === s.id ? ' selected' : '') + '>' + esc(s.label) + '</option>').join('');
    const surfOpts = SURFACES.map((s) => '<option value="' + s.id + '"' + (d.surface === s.id ? ' selected' : '') + '>' + esc(s.label) + '</option>').join('');
    const fontOpts = FONTS.map((f) => '<option value="' + esc(f.css) + '"' + (d.font === f.css ? ' selected' : '') + '>' + esc(f.label) + '</option>').join('');
    const weightOpts = WEIGHTS.map((w) => '<option value="' + w + '"' + (Number(d.weight) === w ? ' selected' : '') + '>' + w + '</option>').join('');
    const glowOpts = ['none', 'soft', 'strong', 'accent', 'crisp'].map((g) => '<option value="' + g + '"' + (d.glow === g ? ' selected' : '') + '>' + ({ none: 'None', soft: 'Soft', strong: 'Strong', accent: 'Accent glow', crisp: 'Crisp emboss' }[g]) + '</option>').join('');
    const trackingNum = Math.round((parseFloat(d.tracking) || 0) * 100);
    const radius = clamp(Number(d.radius) || 0, 0, 48);

    els.customizer.innerHTML =
      '<h3>Design Customizer</h3>' +
      '<div class="ds-preview ds-side-preview ds-surf-' + esc(d.surface || 'matte') + '" id="ds-side-preview">' + miniMarkup() + '</div>' +
      '<label class="ds-field"><span>Design name</span><input id="ds-edit-name" type="text" maxlength="80" value="' + esc(d.name) + '" /></label>' +
      '<div class="ds-field-row">' +
      '<label class="ds-field"><span>Template</span><select id="ds-edit-style">' + styleOpts + '</select></label>' +
      '<label class="ds-field"><span>Surface</span><select id="ds-edit-surface">' + surfOpts + '</select></label>' +
      '</div>' +
      '<label class="ds-field"><span>Typeface (local fonts only)</span><select id="ds-edit-font">' + fontOpts + '</select></label>' +
      '<div class="ds-field-row">' +
      '<label class="ds-field"><span>Weight</span><select id="ds-edit-weight">' + weightOpts + '</select></label>' +
      '<label class="ds-field"><span>Digit glow</span><select id="ds-edit-glow">' + glowOpts + '</select></label>' +
      '</div>' +
      '<div class="ds-field"><span>Corner radius <span id="ds-edit-radius-val">' + radius + 'px</span></span>' +
      '<div class="ds-range-row"><input id="ds-edit-radius" type="range" min="0" max="48" step="1" value="' + radius + '" /></div></div>' +
      '<div class="ds-field"><span>Letter spacing <span id="ds-edit-tracking-val">' + (trackingNum / 100).toFixed(2) + 'em</span></span>' +
      '<div class="ds-range-row"><input id="ds-edit-tracking" type="range" min="-6" max="12" step="1" value="' + trackingNum + '" /></div></div>' +
      '<div class="ds-field"><span>Colors</span><div class="ds-color-row">' +
      '<label>Backdrop<input id="ds-edit-bg" type="color" value="' + esc(d.bgColor) + '" /></label>' +
      '<label>Cards<input id="ds-edit-card" type="color" value="' + esc(d.cardColor) + '" /></label>' +
      '<label>Digits<input id="ds-edit-digit" type="color" value="' + esc(d.digitColor) + '" /></label>' +
      '<label>Accent<input id="ds-edit-accent" type="color" value="' + esc(d.accent) + '" /></label>' +
      '</div></div>' +
      '<div class="ds-side-actions">' +
      '<button type="button" class="btn btn-primary btn-sm" id="ds-apply-btn">Apply to Flip Clock</button>' +
      '<button type="button" class="wg-btn is-sm" id="ds-save-btn">Save to My Designs</button>' +
      '<button type="button" class="wg-btn is-sm" id="ds-export-one">Export JSON</button>' +
      '<button type="button" class="wg-btn is-sm" id="ds-revert-btn">Revert Fields</button>' +
      '</div>' +
      '<div class="ds-side-hint">' + (dsCustomDirty ? 'Edited - apply to update the main flip clock.' : 'Editing a copy of "' + esc(d.name) + '". Changes stay local until you apply or save.') + '</div>';
    syncCustomizerPreview();
  }

  function syncCustomizerPreview() {
    if (!dsCustom) return;
    const prev = document.getElementById('ds-side-preview');
    if (!prev) return;
    const d = dsCustom.design;
    prev.className = 'ds-preview ds-side-preview ds-surf-' + (d.surface || 'matte');
    applyPreviewVars(prev, d);
  }

  function selectDesign(d, silent) {
    if (!d) return;
    dsCustom = { design: Object.assign({}, d) };
    dsCustomSourceId = d.id || '';
    dsCustomDirty = false;
    renderCustomizer();
    if (!silent) {
      try { if (els.customizer && els.customizer.scrollIntoView) els.customizer.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* ignore */ }
    }
  }

  function readCustomizerFields() {
    if (!dsCustom) return;
    const d = dsCustom.design;
    const val = (id) => { const el = document.getElementById(id); return el ? el.value : null; };
    const nm = val('ds-edit-name'); if (nm !== null) d.name = String(nm || 'Custom Design').slice(0, 80);
    const st = val('ds-edit-style'); if (st) d.style = st;
    const sf = val('ds-edit-surface'); if (sf) d.surface = sf;
    const ft = val('ds-edit-font'); if (ft) { d.font = ft; const f = FONTS.find((x) => x.css === ft); d.fontLabel = f ? f.label : 'Custom'; }
    const w = val('ds-edit-weight'); if (w) d.weight = Number(w) || 700;
    const g = val('ds-edit-glow'); if (g) d.glow = g;
    const r = val('ds-edit-radius'); if (r !== null) d.radius = clamp(Number(r) || 0, 0, 48);
    const tr = val('ds-edit-tracking'); if (tr !== null) d.tracking = (Number(tr) / 100).toFixed(2) + 'em';
    const bg = val('ds-edit-bg'); if (bg) d.bgColor = normHex(bg, d.bgColor);
    const card = val('ds-edit-card'); if (card) d.cardColor = normHex(card, d.cardColor);
    const dig = val('ds-edit-digit'); if (dig) d.digitColor = normHex(dig, d.digitColor);
    const ac = val('ds-edit-accent'); if (ac) d.accent = normHex(ac, d.accent);
    d.theme = themeFor(d.bgColor);
    dsCustomDirty = true;
  }

  function onCustomizerEvent(e) {
    if (!dsCustom) return;
    if (e.type === 'input' && !e.target.closest) return;
    if (!e.target.closest('#ds-customizer')) return;
    readCustomizerFields();
    const d = dsCustom.design;
    const rv = document.getElementById('ds-edit-radius-val');
    if (rv) rv.textContent = Math.round(d.radius) + 'px';
    const tv = document.getElementById('ds-edit-tracking-val');
    if (tv) tv.textContent = (parseFloat(d.tracking) || 0).toFixed(2) + 'em';
    const prev = document.getElementById('ds-side-preview');
    if (prev) prev.className = 'ds-preview ds-side-preview ds-surf-' + (d.surface || 'matte');
    syncCustomizerPreview();
  }

  function saveCustom() {
    if (!dsCustom) return;
    readCustomizerFields();
    const src = persistableDesign(dsCustom.design);
    const existingIdx = saved.findIndex((x) => x.id === src.id && src.id.indexOf('saved:') === 0);
    if (existingIdx >= 0) {
      saved[existingIdx] = src;
    } else {
      src.id = 'saved:' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
      saved.unshift(src);
      dsCustom.design.id = src.id;
      dsCustomSourceId = src.id;
    }
    saveSaved();
    dsCustomDirty = false;
    recomputeFilter();
    renderGrid(false);
    renderCustomizer();
    renderActiveBar();
    toast('Saved "' + src.name + '" to My Designs');
  }

  function applyCustom() {
    if (!dsCustom) return;
    readCustomizerFields();
    const d = dsCustom.design;
    if (!d.name) d.name = 'Custom Design';
    const ok = applyDesign(d);
    if (ok) {
      dsCustomDirty = false;
      const hint = dsCustom && els.customizer ? els.customizer.querySelector('.ds-side-hint') : null;
      if (hint) hint.textContent = 'Applied to the main flip clock and saved in settings.';
    }
  }

  function exportDesign(d) {
    if (!d) return;
    const payload = {
      format: 'split-clock-design',
      version: 1,
      app: 'SPLIT Flip Clock',
      exportedAt: new Date().toISOString(),
      design: persistableDesign(d),
    };
    const json = JSON.stringify(payload, null, 2);
    const safe = String(d.name || 'design').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'design';
    const filename = 'split-clock-design-' + safe + '.json';
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 4000);
      toast('Exported ' + filename);
    } catch (e) {
      toast('Export failed in this browser');
    }
  }

  function importPayload(obj) {
    let items = [];
    if (!obj || typeof obj !== 'object') return 0;
    if (Array.isArray(obj.designs)) items = obj.designs;
    else if (obj.design && typeof obj.design === 'object') items = [obj.design];
    else if (obj.bgColor && obj.digitColor) items = [obj];
    let count = 0;
    let last = null;
    items.forEach((raw) => {
      if (!raw || typeof raw !== 'object' || !hexOk(raw.bgColor) || !hexOk(raw.digitColor)) return;
      const d = normalizeSaved(raw);
      d.id = 'saved:' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
      if (!STYLES.some((s) => s.id === raw.style)) d.style = 'classic';
      d.theme = themeFor(d.bgColor);
      saved.unshift(persistableDesign(d));
      count += 1; last = d;
    });
    if (count) {
      saveSaved();
      category = 'all';
      query = '';
      if (els.search) els.search.value = '';
      renderCats();
      renderGrid(true);
      if (last) selectDesign(last, true);
      renderActiveBar();
    }
    return count;
  }

  function onImportFile(file) {
    if (!file) return;
    if (file.size > 512 * 1024) { toast('Import file is larger than 512 KB'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const obj = JSON.parse(String(reader.result || ''));
        const n = importPayload(obj);
        toast(n ? 'Imported ' + n + ' design' + (n === 1 ? '' : 's') + ' into My Designs' : 'No valid clock designs found in that file');
      } catch (e) {
        toast('Could not read that JSON file');
      }
    };
    reader.onerror = () => toast('Could not read that file');
    reader.readAsText(file);
  }

  function surprise() {
    const list = currentFiltered();
    if (!list.length) { toast('No designs match the current filters'); return; }
    const entry = list[Math.floor(Math.random() * list.length)];
    const d = pickDesign(entry);
    if (!d) return;
    selectDesign(d);
    appliedId = d.id;
    markAppliedCards();
    const ok = applyDesign(d, { toast: false });
    if (ok) toast('Surprise design: ' + d.name);
  }

  function wireEvents() {
    if (els.root.dataset.dsWired) return;
    els.root.dataset.dsWired = '1';

    if (els.search) {
      els.search.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          query = els.search.value || '';
          limit = PAGE;
          renderGrid(false);
        }, 140);
      });
    }
    if (els.cats) {
      els.cats.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ds-cat]');
        if (!btn) return;
        category = btn.dataset.dsCat;
        limit = PAGE;
        renderCats();
        renderGrid(false);
      });
    }
    if (els.favToggle) {
      els.favToggle.addEventListener('click', () => {
        favOnly = !favOnly;
        limit = PAGE;
        renderGrid(false);
      });
    }
    if (els.loadMore) els.loadMore.addEventListener('click', loadMore);

    if (els.grid) {
      els.grid.addEventListener('click', (e) => {
        const card = e.target.closest('.ds-card');
        if (!card) return;
        const id = card.dataset.dsId;
        const d = getDesignById(id);
        if (!d) return;
        if (e.target.closest('[data-ds-fav]')) {
          if (favs.has(id)) favs.delete(id); else favs.add(id);
          saveFavs();
          card.classList.toggle('is-favorite', favs.has(id));
          const favBtn = card.querySelector('[data-ds-fav]');
          if (favBtn) {
            favBtn.setAttribute('aria-pressed', favs.has(id) ? 'true' : 'false');
            favBtn.title = favs.has(id) ? 'Remove from favorites' : 'Add to favorites';
          }
          if (favOnly) renderGrid(false); else updateInfo();
          return;
        }
        if (e.target.closest('[data-ds-apply]')) {
          dsCustomSourceId = '';
          dsCustomDirty = false;
          appliedId = id;
          applyDesign(d);
          return;
        }
        /* Clicking the card or Customize loads it into the customizer. */
        selectDesign(d);
      });
    }

    if (els.random) els.random.addEventListener('click', surprise);
    if (els.exportTop) els.exportTop.addEventListener('click', () => {
      if (dsCustom && dsCustom.design) { readCustomizerFields(); exportDesign(dsCustom.design); }
      else toast('Select a design first');
    });
    if (els.importBtn && els.importFile) {
      els.importBtn.addEventListener('click', () => els.importFile.click());
      els.importFile.addEventListener('change', () => {
        const f = els.importFile.files && els.importFile.files[0];
        els.importFile.value = '';
        onImportFile(f);
      });
    }

    if (els.customizer) {
      els.customizer.addEventListener('input', onCustomizerEvent);
      els.customizer.addEventListener('change', onCustomizerEvent);
      els.customizer.addEventListener('click', (e) => {
        if (e.target.closest('#ds-apply-btn')) { applyCustom(); return; }
        if (e.target.closest('#ds-save-btn')) { saveCustom(); return; }
        if (e.target.closest('#ds-export-one')) { if (dsCustom) { readCustomizerFields(); exportDesign(dsCustom.design); } return; }
        if (e.target.closest('#ds-revert-btn')) {
          const base = getDesignById(dsCustomSourceId);
          if (base) {
            selectDesign(base, true);
            toast('Fields reverted to "' + base.name + '"');
          } else if (dsCustom) {
            dsCustom.dirty = false;
            renderCustomizer();
          }
        }
      });
    }
  }

  function init() {
    els.root = document.getElementById('view-designs');
    if (!els.root) return;
    if (!initialized) {
      els.search = document.getElementById('ds-search');
      els.cats = document.getElementById('ds-cats');
      els.favToggle = document.getElementById('ds-fav-toggle');
      els.grid = document.getElementById('ds-grid');
      els.empty = document.getElementById('ds-empty');
      els.loadMore = document.getElementById('ds-load-more');
      els.resultInfo = document.getElementById('ds-result-info');
      els.countChip = document.getElementById('ds-count-chip');
      els.activeBar = document.getElementById('ds-active-bar');
      els.customizer = document.getElementById('ds-customizer');
      els.random = document.getElementById('ds-random');
      els.exportTop = document.getElementById('ds-export');
      els.importBtn = document.getElementById('ds-import-btn');
      els.importFile = document.getElementById('ds-import-file');
      if (!els.grid || !els.customizer) return;
      loadStores();
      const SC = window.SplitClock;
      if (SC && typeof SC.getClockDesign === 'function') appliedId = SC.getClockDesign().id || '';
      wireEvents();
      renderCats();
      renderGrid(false);
      const cur = SC && typeof SC.getClockDesign === 'function' ? SC.getClockDesign() : null;
      const base = cur && cur.id ? getDesignById(cur.id) : null;
      if (base) selectDesign(base, true);
      renderCustomizer();
      renderActiveBar();
      initialized = true;
    } else {
      renderActiveBar();
      markAppliedCards();
    }
  }

  window.SplitClockDesigns = {
    init: init,
    count: function () { return GEN_COUNT + saved.length; },
    generatedCount: GEN_COUNT,
    categories: function () { return CATS.slice(); },
    palettes: function () { return PALETTES.map((p) => p.name); },
    styles: function () { return STYLES.map((s) => s.id); },
    surfaces: function () { return SURFACES.map((s) => s.id); },
    fonts: function () { return FONTS.map((f) => f.label); },
    getDesign: function (id) { return getDesignById(id); },
    getActive: function () { const SC = window.SplitClock; return SC && typeof SC.getClockDesign === 'function' ? SC.getClockDesign() : null; },
    search: function (q, cat, fav, max) {
      const prevQ = query, prevC = category, prevF = favOnly;
      query = q || ''; category = cat || 'all'; favOnly = !!fav;
      const list = filterDesigns().slice(0, max || 50).map(pickDesign).filter(Boolean);
      query = prevQ; category = prevC; favOnly = prevF;
      return list;
    },
    applyDesignById: function (id) {
      const d = getDesignById(id);
      if (!d) return false;
      dsCustomSourceId = '';
      dsCustomDirty = false;
      appliedId = id;
      return applyDesign(d);
    },
    selectDesignById: function (id) { const d = getDesignById(id); if (d) selectDesign(d, true); return !!d; },
    getCustomizer: function () { return dsCustom ? persistableDesign(dsCustom.design) : null; },
    favoritesCount: function () { return favs.size; },
    savedCount: function () { return saved.length; },
    stats: function () {
      return { generated: GEN_COUNT, palettes: P_N, styles: S_N, surfaces: U_N, fonts: F_N, total: GEN_COUNT + saved.length, favorites: favs.size, saved: saved.length };
    },
  };
})();
