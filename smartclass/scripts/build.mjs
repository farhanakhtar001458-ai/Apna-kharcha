/* ==========================================================================
   Smart Class — production build (zero dependencies beyond esbuild).
   Produces:
     dist/                          self-contained app (relative asset paths)
     dist/app.js                    bundled + minified IIFE of src/*
     dist/sw.js                     service worker with relative cache list
     dist/smart-class-standalone.html   ONE file: HTML + CSS + JS inlined
     dist/smart-class.zip           the whole dist, ready to download
   Run:  npm run build
   ========================================================================== */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(ROOT, 'dist');

function log(...args) { console.log('•', ...args); }

/* ------------------------------- 1. bundle -------------------------------- */

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(DIST, 'icons'), { recursive: true });

await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'app.js')],
  bundle: true,
  format: 'iife',
  minify: true,
  target: ['es2020'],
  legalComments: 'none',
  outfile: path.join(DIST, 'app.js'),
  logLevel: 'warning',
});
log('bundled src/ → dist/app.js');

/* ----------------------------- 2. index.html ------------------------------ */

let index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
index = index
  .replace(/href="\//g, 'href="./')
  .replace(/src="\//g, 'src="./')
  .replace('<script type="module" src="./src/app.js"></script>', '<script src="./app.js" defer></script>');
if (index.includes('/src/app.js')) throw new Error('script tag rewrite failed');
fs.writeFileSync(path.join(DIST, 'index.html'), index);
log('rewrote index.html to relative paths + bundled script');

/* --------------------------- 3. static assets ----------------------------- */

for (const f of ['styles.css', 'favicon.svg', 'manifest.webmanifest']) {
  fs.copyFileSync(path.join(ROOT, f), path.join(DIST, f));
}
for (const f of fs.readdirSync(path.join(ROOT, 'icons'))) {
  fs.copyFileSync(path.join(ROOT, 'icons', f), path.join(DIST, 'icons', f));
}

// manifest: relative icons + start_url so /dist/ works as its own app root
let manifest = fs.readFileSync(path.join(DIST, 'manifest.webmanifest'), 'utf8');
manifest = manifest
  .replace(/"\/icons\//g, '"icons/')
  .replace(/"start_url": "\/"/, '"start_url": "./"')
  .replace(/"scope": "\/"/, '"scope": "./"');
fs.writeFileSync(path.join(DIST, 'manifest.webmanifest'), manifest);

/* --------------------------- 4. service worker ---------------------------- */

let sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
// dist ships the bundle, not the source modules — swap the precache list first
sw = sw.replace(
  /const SHELL = \[[^\]]*\];/,
  [
    'const SHELL = [',
    "  './',",
    "  './index.html',",
    "  './app.js',",
    "  './styles.css',",
    "  './manifest.webmanifest',",
    "  './favicon.svg',",
    "  './icons/icon-192.png',",
    "  './icons/icon-512.png',",
    '];',
  ].join('\n'),
);
// every remaining quoted root-absolute path ('/x', '/icons/y') becomes relative
sw = sw.replace(/'(\/[A-Za-z0-9._/-]*)'/g, (m, p) => `'./${p.replace(/^\//, '')}'`);
fs.writeFileSync(path.join(DIST, 'sw.js'), sw);
log('generated dist/sw.js with bundle-aware relative cache paths');

/* --------------------------- 5. standalone file --------------------------- */

const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const js = fs.readFileSync(path.join(DIST, 'app.js'), 'utf8');
const favicon = fs.readFileSync(path.join(ROOT, 'favicon.svg'), 'utf8');
const faviconData = `data:image/svg+xml;base64,${Buffer.from(favicon).toString('base64')}`;

// NOTE: replacements use functions — minified JS can contain literal `$&`
// (esbuild names variables `$`), and a string replacement would interpret
// `$&` as "the matched text" and re-inject the script tag into the output.
let standalone = index
  .replace(/<link rel="manifest"[^>]*>\s*/g, '')
  .replace(/<link rel="apple-touch-icon"[^>]*>\s*/g, '')
  .replace(/<link rel="icon"[^>]*>/, () => `<link rel="icon" href="${faviconData}" />`)
  .replace('<link rel="stylesheet" href="./styles.css" />', () => `<style>\n${css}\n</style>`)
  .replace('<script src="./app.js" defer></script>', () => `<script>\n${js}\n</script>`);
if (standalone.includes('./app.js') || standalone.includes('./styles.css')) {
  throw new Error('standalone inline rewrite failed');
}
const standalonePath = path.join(DIST, 'smart-class-standalone.html');
fs.writeFileSync(standalonePath, standalone);
log('inlined CSS + JS → dist/smart-class-standalone.html');

/* --------------------------------- 6. zip --------------------------------- */

const zipPath = path.join(DIST, 'smart-class.zip');
if (fs.existsSync(zipPath)) fs.rmSync(zipPath);
const zipEntries = [
  'index.html', 'app.js', 'styles.css', 'sw.js', 'manifest.webmanifest',
  'favicon.svg', 'smart-class-standalone.html', 'icons',
];
execFileSync('zip', ['-q', '-r', '-X', zipPath, ...zipEntries], { cwd: DIST });
log('packed dist/smart-class.zip');

/* -------------------------------- summary --------------------------------- */

const kb = (p) => `${(fs.statSync(p).size / 1024).toFixed(1)} kB`;
console.log('\nBuild complete:');
console.log(`  dist/index.html                    ${kb(path.join(DIST, 'index.html'))}`);
console.log(`  dist/app.js (bundled, minified)    ${kb(path.join(DIST, 'app.js'))}`);
console.log(`  dist/smart-class-standalone.html   ${kb(standalonePath)}`);
console.log(`  dist/smart-class.zip               ${kb(zipPath)}`);
console.log('\nDownload endpoints: /download  ·  /download/single');
