/* Copies the web app from the parent flip-clock folder into ./app so the
   desktop build always ships the latest version of the clock. */
const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '..');
const DST = path.join(__dirname, 'app');
const FILES = [
  'index.html', 'style.css', 'spatial.css', 'script.js', 'spatial.js', 'weather.js', 'engine-wasm.js',
  'widgets.css', 'widgets.js', 'extra-widgets.js', 'liquid-glass.js', 'logo.svg',
  'clock-studio.css', 'clock-studio.js', 'calendar.css', 'calendar.js', 'native-widgets.js',
  'desktop-widget.html', 'desktop-widget.css', 'desktop-widget.js'
];

fs.mkdirSync(DST, { recursive: true });
let changed = 0;
for (const name of FILES) {
  const from = path.join(SRC, name);
  const to = path.join(DST, name);
  if (!fs.existsSync(from)) {
    console.error(`[sync] missing source file: ${from}`);
    process.exitCode = 1;
    continue;
  }
  fs.copyFileSync(from, to);
  changed++;
}
console.log(`[sync] copied ${changed}/${FILES.length} app files into ${DST}`);
