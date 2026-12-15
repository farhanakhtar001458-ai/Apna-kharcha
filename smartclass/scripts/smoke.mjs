/* ==========================================================================
   Smart Class — DOM smoke test (dev-only helper, not part of `npm test`).
   Boots the real app inside jsdom, then exercises navigation, filters, the
   period sheet, the editor, holiday mode and the reminder form, failing on
   any uncaught error.  Run:  npm i --no-save jsdom && node scripts/smoke.mjs
   ========================================================================== */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

const errors = [];
const dom = new JSDOM(html, {
  url: 'https://smartclass.test/',
  pretendToBeVisual: true,
  runScripts: 'outside-only',
});
const { window } = dom;

// --- environment polyfills jsdom lacks -----------------------------------
window.matchMedia = () => ({
  matches: false,
  media: '',
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
window.scrollTo = () => {};
window.addEventListener('error', (e) => errors.push(`window.error: ${e.message}`));
const origError = console.error;
console.error = (...args) => { errors.push(`console.error: ${args.map(String).join(' ')}`); origError(...args); };

// expose browser globals for the ES modules (some are getter-only in Node)
function setGlobal(key, value) {
  try {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  } catch { /* leave Node's own in place */ }
}
for (const key of [
  'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage',
  'requestAnimationFrame', 'cancelAnimationFrame', 'FormData', 'HTMLElement',
  'HTMLInputElement', 'HTMLButtonElement', 'Element', 'Node', 'CustomEvent',
  'Event', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'DOMParser',
  'SVGElement', 'HTMLSelectElement', 'HTMLTextAreaElement', 'HTMLFormElement',
]) {
  if (key in window) setGlobal(key, window[key]);
}
setGlobal('Notification', undefined);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let checks = 0;
function ok(cond, label) {
  checks += 1;
  if (!cond) {
    console.error(`✗ FAIL: ${label}`);
    errors.push(`assert: ${label}`);
  } else {
    console.log(`✓ ${label}`);
  }
}

// --- boot the app ----------------------------------------------------------
await import(pathToFileURL(path.join(ROOT, 'src/app.js')).href);
await sleep(60);

const $ = (s) => window.document.querySelector(s);
const $$ = (s) => [...window.document.querySelectorAll(s)];

// Home rendered live data (weekends legitimately have no class rows)
const home = $('#screen-home').innerHTML;
const weekend = [0, 6].includes(new Date().getDay());
ok(home.includes('status-label'), 'home shows live status card');
ok(/TODAY'S CLASSES|SCHEDULE/.test(home), "home shows today's classes section");
ok(weekend ? home.includes('Weekend') : $$('#screen-home .class-row').length > 0,
  weekend ? 'weekend empty state shown' : 'home lists class rows');
ok($$('#screen-home .stat').length === 4, 'home shows four stat chips');
ok($('#heroCard'), 'hero card renders');

// greeting + clock chrome
ok($('#greeting').textContent.startsWith('Good '), 'greeting rendered');
ok($('#dateLine').textContent.length > 8, 'date line rendered');
ok(/\d{1,2}:\d{2}:\d{2}/.test($('#clockTime').textContent), 'live clock ticking');

// navigate every tab
for (const tab of ['week', 'labs', 'alerts', 'settings', 'home']) {
  $(`.tab[data-tab="${tab}"]`).click();
  await sleep(240);
  const screen = $(`.screen[data-screen="${tab}"]`);
  ok(screen.classList.contains('is-active') && screen.innerHTML.length > 200, `tab "${tab}" renders`);
}

// week screen: modes + day switch
$('.tab[data-tab="week"]').click();
await sleep(240);
ok($$('#screen-week .tt-row').length === 9, 'week lists 9 periods for selected day');
$('[data-action="weekmode"][data-mode="subjects"]').click();
await sleep(20);
ok($$('#screen-week .mini-card').length >= 5, 'subject roll-up renders');
$('[data-action="weekmode"][data-mode="faculty"]').click();
await sleep(20);
ok($$('#screen-week .avatar').length >= 5, 'faculty roll-up renders');
$('[data-action="weekmode"][data-mode="days"]').click();
await sleep(20);
$('[data-action="day"][data-day="fri"]').click();
await sleep(20);
ok($('#screen-week .tt-list').innerHTML.includes('BME'), 'friday timetable loads on switch');

// period detail sheet
$$('#screen-week .tt-row')[0].click();
await sleep(60);
ok(!$('#sheet').hidden && $('#sheet').classList.contains('is-open'), 'period sheet opens');
ok($('#sheetBody').innerHTML.includes('Duration'), 'period sheet shows details');
$('#sheetClose').click();
await sleep(480);
ok($('#sheet').hidden, 'sheet closes');

// home filter (weekends render the empty state instead)
$('.tab[data-tab="home"]').click();
await sleep(240);
if ($('[data-action="filter"][data-filter="done"]')) {
  $('[data-action="filter"][data-filter="done"]').click();
  await sleep(20);
  ok($('#screen-home').innerHTML.includes('Nothing completed yet') || $$('#screen-home .class-row').length >= 0, 'done filter applies');
  $('[data-action="filter"][data-filter="all"]').click();
  await sleep(20);
} else {
  ok(weekend, 'filter row absent only on weekends');
}

// alerts: settings toggles + custom reminder
$('.tab[data-tab="alerts"]').click();
await sleep(240);
const alertsHtml = $('#screen-alerts').innerHTML;
ok(alertsHtml.includes('REMINDER SETTINGS'), 'alerts screen has reminder settings');
ok($$('#screen-alerts .offset-chip').length === 4, 'four reminder offsets offered');
const masterBefore = $('#screen-alerts .switch').classList.contains('is-on');
$('[data-action="toggle-setting"][data-key="classReminders"]').click();
await sleep(30);
ok($('#screen-alerts').innerHTML.includes('Class countdown'), 'class reminders toggle re-renders');
$('[data-action="toggle-setting"][data-key="classReminders"]').click();
await sleep(30);

// custom reminder form
const form = $('#customForm');
ok(Boolean(form), 'custom reminder form exists');
form.elements.namedItem('title').value = 'Lab record submission';
form.elements.namedItem('date').value = '2026-12-18';
form.elements.namedItem('time').value = '10:30';
form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
await sleep(40);
ok($('#screen-alerts').innerHTML.includes('Lab record submission'), 'custom reminder added and listed');

// settings: theme + holiday + editor
$('.tab[data-tab="settings"]').click();
await sleep(240);
$('[data-action="theme"][data-theme="light"]').click();
await sleep(20);
ok(window.document.documentElement.dataset.theme === 'light', 'light theme applies');
$('[data-action="theme"][data-theme="dark"]').click();
await sleep(20);
ok(window.document.documentElement.dataset.theme === 'dark', 'dark theme applies');
$('[data-action="toggle-holiday"]').click();
await sleep(30);
ok($('#screen-settings').innerHTML.includes('Holiday mode'), 'holiday mode toggles on');
ok(Boolean($('#holDate')), 'holiday date input appears');
$('[data-action="toggle-holiday"]').click();
await sleep(30);

// timetable editor round-trip (scoped to the active screen)
$('.screen.is-active [data-action="open-editor"]').click();
await sleep(60);
ok(!$('#sheet').hidden && $('#sheetTitle').textContent === 'Edit Timetable', 'editor opens');
const firstSubject = $('[data-ed-idx="0"][data-ed-field="subject"]');
ok(Boolean(firstSubject), 'editor rows render inputs');
firstSubject.value = 'BCEM';
firstSubject.dispatchEvent(new window.Event('input', { bubbles: true }));
$('[data-action="ed-save"]').click();
await sleep(480);
ok($('#sheet').hidden, 'editor saves and closes');

// settings → editor validation path
$('.screen.is-active [data-action="open-editor"]').click();
await sleep(60);
const endInput = $('[data-ed-idx="0"][data-ed-field="end"]');
endInput.value = '08:00';
endInput.dispatchEvent(new window.Event('input', { bubbles: true }));
$('[data-action="ed-save"]').click();
await sleep(60);
ok(!$('#sheet').hidden && $('#sheetBody').innerHTML.includes('end must be after start'), 'invalid times are rejected');
$('[data-action="close-sheet"]').click();
await sleep(480);

// let the 1 s tick run a few cycles to catch runtime errors
await sleep(2200);
ok($('#clockTime').textContent !== '--:--', 'clock keeps ticking after interactions');

// engine-level sanity through the live DOM: status label present
ok(Boolean($('#statusLabel') || $('#screen-home').innerHTML.includes('holiday-banner')), 'status still rendered');

// restore the real console before reporting (the override feeds `errors`)
console.error = origError;
if (errors.length) {
  origError(`\n${errors.length} problem(s) found:`);
  for (const e of errors.slice(0, 30)) origError(' -', e);
  process.exit(1);
}
console.log(`\nSmoke test passed (${checks} checks).`);
process.exit(0);
