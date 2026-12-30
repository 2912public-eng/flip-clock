/* Renders ../logo.svg into the Android launcher icon set:
   - legacy ic_launcher.png (rounded-square plate + logo) for mdpi..xxxhdpi
   - legacy ic_launcher_round.png (circular plate + logo) for mdpi..xxxhdpi
   - adaptive ic_launcher_foreground.png (transparent 108dp canvas, logo inside
     the 66dp safe zone) for mdpi..xxxhdpi
   Uses the sharp install from ../desktop/node_modules. */
const fs = require('fs');
const path = require('path');

function loadSharp() {
  const candidates = [
    path.join(__dirname, '..', 'desktop', 'node_modules', 'sharp'),
    'sharp',
  ];
  for (const c of candidates) {
    try {
      return require(c);
    } catch (e) {
      /* try next */
    }
  }
  throw new Error('sharp not found - run "npm install" in ../desktop first');
}
const sharp = loadSharp();

const ROOT = __dirname;
const LOGO = path.join(ROOT, '..', 'logo.svg');
const RES = path.join(ROOT, 'res');

const DENSITIES = [
  { name: 'mdpi', legacy: 48, foreground: 108 },
  { name: 'hdpi', legacy: 72, foreground: 162 },
  { name: 'xhdpi', legacy: 96, foreground: 216 },
  { name: 'xxhdpi', legacy: 144, foreground: 324 },
  { name: 'xxxhdpi', legacy: 192, foreground: 432 },
];

function logoInner() {
  return fs
    .readFileSync(LOGO, 'utf8')
    .replace(/^<\?xml[^>]*\?>\s*/i, '')
    .replace(/<svg[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '');
}

const PLATE_DEFS = `
    <linearGradient id="plate" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#123230"/>
      <stop offset="0.5" stop-color="#0a1620"/>
      <stop offset="1" stop-color="#1a0f26"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.22" cy="0.16" r="0.9">
      <stop offset="0" stop-color="#58ffc8" stop-opacity="0.42"/>
      <stop offset="0.45" stop-color="#3f8cff" stop-opacity="0.14"/>
      <stop offset="1" stop-color="#000000" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="edge" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#8ffff0" stop-opacity="0.85"/>
      <stop offset="0.5" stop-color="#7ab8ff" stop-opacity="0.35"/>
      <stop offset="1" stop-color="#ff8ad8" stop-opacity="0.8"/>
    </linearGradient>`;

/* Legacy rounded-square plate with the logo centred on it (64x64 canvas). */
function legacySvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <defs>${PLATE_DEFS}</defs>
  <rect x="0" y="0" width="64" height="64" rx="14" fill="url(#plate)"/>
  <rect x="0" y="0" width="64" height="64" rx="14" fill="url(#glow)"/>
  <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="13.25" fill="none" stroke="url(#edge)" stroke-width="1.3"/>
  <g transform="translate(9.5 9.5) scale(0.703125)">${logoInner()}</g>
</svg>`;
}

/* Circular version for launchers that request a round icon. */
function roundSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <defs>${PLATE_DEFS}<clipPath id="disc"><circle cx="32" cy="32" r="32"/></clipPath></defs>
  <g clip-path="url(#disc)">
    <rect x="0" y="0" width="64" height="64" fill="url(#plate)"/>
    <rect x="0" y="0" width="64" height="64" fill="url(#glow)"/>
    <g transform="translate(9.5 9.5) scale(0.703125)">${logoInner()}</g>
    <circle cx="32" cy="32" r="31.35" fill="none" stroke="url(#edge)" stroke-width="1.3"/>
  </g>
</svg>`;
}

/* Adaptive foreground: transparent 108x108 canvas. The 64-unit logo tile is
   drawn at 81dp (scale .75), so the card itself is ~42x39dp - it sits fully
   inside the 66dp safe zone and fills the 72dp mask viewport nicely. */
function foregroundSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" width="108" height="108">
  <g transform="translate(30 30) scale(0.75)">${logoInner()}</g>
</svg>`;
}

async function renderPng(svg, size, out) {
  const buf = await sharp(Buffer.from(svg, 'utf8'), { density: Math.max(384, size * 6) })
    .resize(size, size, { fit: 'fill' })
    .png({ compressionLevel: 9 })
    .toBuffer();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
}

(async () => {
  const legacy = legacySvg();
  const round = roundSvg();
  const fg = foregroundSvg();
  for (const d of DENSITIES) {
    const dir = path.join(RES, 'mipmap-' + d.name);
    await renderPng(legacy, d.legacy, path.join(dir, 'ic_launcher.png'));
    await renderPng(round, d.legacy, path.join(dir, 'ic_launcher_round.png'));
    await renderPng(fg, d.foreground, path.join(dir, 'ic_launcher_foreground.png'));
  }
  /* Preview (not packaged) for quick inspection */
  await renderPng(legacy, 256, path.join(ROOT, 'build', 'icon-preview-legacy.png'));
  await renderPng(fg, 324, path.join(ROOT, 'build', 'icon-preview-foreground.png'));
  console.log('[icons] wrote launcher icons for ' + DENSITIES.map((d) => d.name).join(', '));
})().catch((err) => {
  console.error('[icons] failed:', err);
  process.exit(1);
});
