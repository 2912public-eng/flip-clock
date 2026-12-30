/* Renders ../logo.svg into a multi-resolution Windows .ico (PNG-compressed
   entries: 256, 128, 64, 48, 32, 24, 16 px) using sharp. */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = __dirname;
const SVG = path.join(ROOT, 'app', 'logo.svg');
const OUT = path.join(ROOT, 'assets', 'icon.ico');
const PREVIEW = path.join(ROOT, 'assets', 'icon-256.png');

const SIZES = [256, 128, 64, 48, 32, 24, 16];

/* The app logo is a 64×64 rounded card. Give the icon a little breathing room
   on a transparent canvas and add a soft squircle plate so it reads well on
   both light and dark Windows taskbars. */
function buildSvg() {
  const logo = fs.readFileSync(SVG, 'utf8');
  const inner = logo
    .replace(/^<\?xml[^>]*\?>\s*/i, '')
    .replace(/<svg[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <defs>
    <linearGradient id="plate" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0e2a2a"/>
      <stop offset="0.5" stop-color="#0a1620"/>
      <stop offset="1" stop-color="#120b1c"/>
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
    </linearGradient>
  </defs>
  <rect x="1" y="1" width="62" height="62" rx="15" fill="url(#plate)"/>
  <rect x="1" y="1" width="62" height="62" rx="15" fill="url(#glow)"/>
  <rect x="1.5" y="1.5" width="61" height="61" rx="14.5" fill="none" stroke="url(#edge)" stroke-width="1.2"/>
  <g transform="translate(11 11) scale(0.65625)">${inner}</g>
</svg>`;
}

function makeIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  const dir = Buffer.alloc(16 * count);
  let offset = 6 + 16 * count;
  entries.forEach((e, i) => {
    const o = 16 * i;
    dir.writeUInt8(e.size >= 256 ? 0 : e.size, o);
    dir.writeUInt8(e.size >= 256 ? 0 : e.size, o + 1);
    dir.writeUInt8(0, o + 2);
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(e.data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.data.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.data)]);
}

(async () => {
  fs.mkdirSync(path.join(ROOT, 'assets'), { recursive: true });
  const svg = Buffer.from(buildSvg(), 'utf8');
  const entries = [];
  for (const size of SIZES) {
    const png = await sharp(svg, { density: 384 })
      .resize(size, size, { fit: 'fill' })
      .png({ compressionLevel: 9 })
      .toBuffer();
    entries.push({ size, data: png });
    if (size === 256) fs.writeFileSync(PREVIEW, png);
  }
  fs.writeFileSync(OUT, makeIco(entries));
  console.log(`[icon] wrote ${OUT} (${SIZES.join(', ')} px)`);
})().catch((err) => {
  console.error('[icon] failed:', err);
  process.exit(1);
});
