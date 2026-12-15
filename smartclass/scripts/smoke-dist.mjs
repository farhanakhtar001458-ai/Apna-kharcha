/* One-off: boot the BUILT bundle (dist/) inside jsdom and verify it works. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(ROOT, 'dist');
const errors = [];

const dom = await JSDOM.fromFile(path.join(DIST, 'index.html'), {
  runScripts: 'dangerously',
  resources: 'usable',
  pretendToBeVisual: true,
  beforeParse(window) {
    window.matchMedia = () => ({
      matches: false, media: '', addEventListener() {}, removeEventListener() {},
      addListener() {}, removeListener() {},
    });
    window.scrollTo = () => {};
    window.addEventListener('error', (e) => errors.push(`window.error: ${e.message || e.error}`));
    // simulate the Android wrapper's JS bridge
    window.SmartClassAndroid = {
      notify(title, body) { window.__nativeNotified = { title, body }; return true; },
      isAvailable() { return true; },
    };
  },
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let checks = 0;
const ok = (cond, label) => {
  checks += 1;
  console.log(`${cond ? '✓' : '✗ FAIL:'} ${label}`);
  if (!cond) errors.push(`assert: ${label}`);
};

await sleep(500);
const $ = (s) => dom.window.document.querySelector(s);
const $$ = (s) => [...dom.window.document.querySelectorAll(s)];

ok($('#screen-home') && $('#screen-home').innerHTML.length > 500, 'bundled app boots and renders home');
ok($('#greeting')?.textContent.startsWith('Good '), 'greeting rendered from bundle');
ok($$('#screen-home .class-row').length > 0 || dom.window.document.body.innerHTML.includes('Weekend'), 'class rows or weekend state present');
ok(Boolean($('#heroCard')), 'hero card present');

$('.tab[data-tab="week"]')?.click();
await sleep(260);
ok($('.screen[data-screen="week"]').classList.contains('is-active') && $$('#screen-week .tt-row').length === 9, 'bundled tab navigation works');

$('.tab[data-tab="alerts"]')?.click();
await sleep(260);
ok($('#screen-alerts').innerHTML.includes('REMINDER SETTINGS'), 'alerts screen renders from bundle');
ok($('#screen-alerts').innerHTML.includes('Notifications are enabled'),
  'bridge presence reported as granted');

// native bridge delivery path (what the Android APK uses)
$('[data-action="test-notif"]')?.click();
await sleep(150);
ok(dom.window.__nativeNotified && dom.window.__nativeNotified.title === 'Smart Class is live',
  'test notification routed through the native bridge');
ok($('#screen-alerts').innerHTML.includes('Smart Class is live'),
  'notification logged in the Notification Center');

await sleep(1200); // let the tick loop run

if (errors.length) {
  console.error(`${errors.length} problem(s):`);
  for (const e of errors.slice(0, 10)) console.error(' -', e);
  process.exit(1);
}
console.log(`\nDist smoke passed (${checks} checks).`);
process.exit(0);
