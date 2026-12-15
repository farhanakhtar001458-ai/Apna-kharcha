/* Smart Class — engine & data tests (node --test, zero dependencies). */

import test from 'node:test';
import assert from 'node:assert/strict';

import { DAY_KEYS, DEFAULT_TIMETABLE, defaultTimetable, subjectName } from '../data/timetable.js';
import * as E from '../src/engine.js';
import { Store, sanitizeTimetable, DEFAULT_SETTINGS } from '../src/store.js';

/* ------------------------------ time helpers ------------------------------ */

test('parseHM handles 24h, 12h and rejects junk', () => {
  assert.equal(E.parseHM('09:00'), 540);
  assert.equal(E.parseHM('13:20'), 800);
  assert.equal(E.parseHM('9:00 AM'), 540);
  assert.equal(E.parseHM('12:00 AM'), 0);
  assert.equal(E.parseHM('12:00 PM'), 720);
  assert.equal(E.parseHM('7:05 pm'), 1145);
  assert.equal(E.parseHM('25:00'), null);
  assert.equal(E.parseHM('09:61'), null);
  assert.equal(E.parseHM('nope'), null);
});

test('fmtTime renders 12-hour clock', () => {
  assert.equal(E.fmtTime('09:00'), '9:00 AM');
  assert.equal(E.fmtTime('00:15'), '12:15 AM');
  assert.equal(E.fmtTime('12:40'), '12:40 PM');
  assert.equal(E.fmtTime('16:30'), '4:30 PM');
});

test('fmtDuration and countdownText', () => {
  assert.equal(E.fmtDuration(15), '15 minutes');
  assert.equal(E.fmtDuration(1), '1 minute');
  assert.equal(E.fmtDuration(60), '1 hour');
  assert.equal(E.fmtDuration(90), '1 hour 30 minutes');
  assert.equal(E.countdownText(15 * 60000), 'in 15 minutes');
  assert.match(E.countdownText(30 * 1000), /seconds/);
  assert.equal(E.countdownText(0), 'now');
});

test('minutesUntil is the single countdown rounding rule', () => {
  // below one hour: round UP (hero "37 MINUTES" === "Starts in 37 minutes")
  assert.equal(E.minutesUntil(36 * 60000 + 20000), 37);
  assert.equal(E.countdownText(36 * 60000 + 20000), 'in 37 minutes');
  assert.equal(E.minutesUntil(60000), 1);
  // from one hour: round DOWN so the h:mm display stays 1:59 → 1:00
  assert.equal(E.minutesUntil(85 * 60000 + 20000), 85);
  assert.equal(E.minutesUntil(3600e3), 60);
  assert.equal(E.minutesUntil(0), 0);
  assert.equal(E.minutesUntil(-5000), 0);
});

test('durationMin of a college period', () => {
  assert.equal(E.durationMin({ start: '11:00', end: '11:50' }), 50);
  assert.equal(E.durationMin({ start: '12:40', end: '13:20' }), 40);
  assert.equal(E.durationMin({ start: '09:00', end: '10:00' }), 60);
});

/* -------------------------------- weekdays -------------------------------- */

test('dayKeyFor maps Mon–Fri and rejects weekends', () => {
  assert.equal(E.dayKeyFor(new Date(2024, 0, 1)), 'mon'); // Monday
  assert.equal(E.dayKeyFor(new Date(2024, 0, 2)), 'tue');
  assert.equal(E.dayKeyFor(new Date(2024, 0, 3)), 'wed');
  assert.equal(E.dayKeyFor(new Date(2024, 0, 4)), 'thu');
  assert.equal(E.dayKeyFor(new Date(2024, 0, 5)), 'fri');
  assert.equal(E.dayKeyFor(new Date(2024, 0, 6)), null); // Saturday
  assert.equal(E.dayKeyFor(new Date(2024, 0, 7)), null); // Sunday
});

test('ymd pads correctly', () => {
  assert.equal(E.ymd(new Date(2026, 11, 15)), '2026-12-15');
  assert.equal(E.ymd(new Date(2026, 0, 5)), '2026-01-05');
});

/* ---------------------------- timetable content --------------------------- */

test('every weekday has the college day structure', () => {
  const tt = defaultTimetable();
  for (const day of DAY_KEYS) {
    assert.equal(tt[day].length, 9, `${day} should have 9 slots`);
    const lunch = tt[day].find((p) => p.type === 'lunch');
    assert.ok(lunch, `${day} has lunch`);
    assert.equal(lunch.start, '12:40');
    assert.equal(lunch.end, '13:20');
    // sorted by start time
    const starts = tt[day].map((p) => E.parseHM(p.start));
    const sorted = [...starts].sort((a, b) => a - b);
    assert.deepEqual(starts, sorted, `${day} periods are time-sorted`);
    // ids unique
    const ids = tt[day].map((p) => p.id);
    assert.equal(new Set(ids).size, ids.length, `${day} ids unique`);
  }
});

test('original sheet spot-checks', () => {
  const tt = defaultTimetable();
  const [m1] = tt.mon;
  assert.equal(m1.start, '09:00');
  assert.equal(m1.end, '10:00');
  assert.equal(m1.subject, 'BCEM');
  assert.equal(m1.faculty, 'SB');

  const monLab = tt.mon.find((p) => p.type === 'lab');
  assert.equal(monLab.start, '11:00');
  assert.deepEqual(monLab.groups.map((g) => [g.subject, g.batch]), [['PHY', 'B1'], ['BME', 'B2']]);

  const friLast = tt.fri[tt.fri.length - 1];
  assert.equal(friLast.subject, 'M-I');
  assert.equal(friLast.faculty, 'RS');
  assert.equal(friLast.start, '15:45');

  const tueLib = tt.tue.find((p) => p.type === 'library');
  assert.equal(tueLib.start, '11:50');
  assert.equal(tueLib.end, '12:40');

  const thuContd = tt.thu.find((p) => p.contd);
  assert.ok(thuContd, 'Thursday keeps its (Contd.) marker');
  assert.equal(thuContd.subject, 'M-I');
});

/* ------------------------------ day snapshots ----------------------------- */

function snapAt(h, m, dayIdx = 0, holiday = { enabled: false, date: '' }) {
  // 2024-01-01 is a Monday
  const date = new Date(2024, 0, 1 + dayIdx, h, m, 0, 0);
  const key = E.dayKeyFor(date);
  return E.daySnapshot(date, defaultTimetable()[key], holiday);
}

test('before college: next class is the 9:00 lecture', () => {
  const s = snapAt(8, 0);
  assert.equal(s.state, 'before-class');
  assert.equal(s.next.subject, 'BCEM');
  assert.equal(s.completed, 0);
  assert.equal(s.total, 8); // 9 slots minus lunch
  assert.equal(s.remaining, 8);
});

test('during first class: current highlighted, nothing completed yet', () => {
  const s = snapAt(9, 30);
  assert.equal(s.state, 'current-class');
  assert.equal(s.current.subject, 'BCEM');
  assert.equal(s.completed, 0);
  assert.equal(s.remaining, 8);
});

test('10:05 is a break between periods', () => {
  const s = snapAt(10, 5);
  assert.equal(s.state, 'break');
  assert.equal(s.next.subject, 'M-I');
  assert.equal(s.completed, 1);
});

test('12:00 is inside the practical block', () => {
  const s = snapAt(12, 0);
  assert.equal(s.state, 'current-lab');
  assert.ok(s.ongoingLab, 'a lab session is running');
  assert.equal(s.ongoingLab.start, '11:00');
  assert.equal(s.ongoingLab.end, '12:40');
});

test('13:00 is lunch', () => {
  const s = snapAt(13, 0);
  assert.equal(s.state, 'lunch');
  assert.equal(s.current.type, 'lunch');
});

test('16:00 last class in progress, 17:00 college finished', () => {
  const mid = snapAt(16, 0);
  assert.equal(mid.state, 'current-class');
  assert.equal(mid.current.subject, 'BME');
  assert.equal(mid.completed, 7);

  const end = snapAt(17, 0);
  assert.equal(end.state, 'after-college');
  assert.equal(end.completed, 8);
  assert.equal(end.remaining, 0);
  assert.equal(end.next, null);
});

test('saturday and sunday report weekend, never a stale day', () => {
  const sat = new Date(2024, 0, 6, 11, 0);
  const s = E.daySnapshot(sat, defaultTimetable()[E.dayKeyFor(sat)] || [], { enabled: false });
  assert.equal(s.weekend, true);
  assert.equal(s.state, 'weekend');
  assert.equal(s.total, 0);
});

test('holiday mode flags the day', () => {
  const s = snapAt(9, 0, 0, { enabled: true, date: '2024-01-01', label: 'Test Break' });
  assert.equal(s.holiday, true);
  assert.equal(s.state, 'holiday');
  assert.equal(s.holidayLabel, 'Test Break');
});

test('snapshot never borrows another day', () => {
  // Tuesday 9:00 is PHY, not Monday's BCEM
  const tue = snapAt(9, 0, 1);
  assert.equal(tue.current.subject, 'PHY');
  // Wednesday 9:00 is BCE
  const wed = snapAt(9, 0, 2);
  assert.equal(wed.current.subject, 'BCE');
});

/* ---------------------------- laboratory logic ---------------------------- */

test('lab sessions merge lab + contd slots into one practical', () => {
  const tt = defaultTimetable();
  const mon = E.labSessionsOfDay('mon', tt.mon);
  assert.equal(mon.length, 1);
  assert.equal(mon[0].start, '11:00');
  assert.equal(mon[0].end, '12:40');
  assert.deepEqual(mon[0].subjects, ['PHY', 'BME']);
  assert.deepEqual(mon[0].groups.map((g) => g.batch), ['B1', 'B2']);
});

test('Tuesday practical reads as one 90-minute session, not two 45s', () => {
  const tt = defaultTimetable();
  const tue = E.labSessionsOfDay('tue', tt.tue);
  assert.equal(tue.length, 1);
  assert.equal(tue[0].start, '15:00');
  assert.equal(tue[0].end, '16:30');
  assert.equal(Math.round((tue[0].endMs - tue[0].startMs) / 60000), 90);

  // before it opens: the hero's NEXT PRACTICAL resolves to the merged session
  const before = snapAt(14, 20, 1);
  assert.equal(before.next.type, 'lab');
  const src = E.sessionForSlot(before, before.next);
  assert.ok(src, 'raw lab slot resolves to its merged session');
  assert.equal(src.start, '15:00');
  assert.equal(src.end, '16:30');

  // while it runs: status copy shows 3:00 PM – 4:30 PM, never 3:00 – 3:45
  const mid = snapAt(15, 20, 1);
  assert.equal(mid.state, 'current-lab');
  assert.equal(mid.next.type, 'labContd');
  const src2 = E.sessionForSlot(mid, mid.next);
  assert.ok(src2, 'continuation slot maps to the same session');
  assert.equal(src2.end, '16:30');
  const copy = E.stateCopy(mid);
  assert.match(copy.detail, /3:00 PM – 4:30 PM/);
  assert.ok(!/3:00 PM – 3:45 PM/.test(copy.detail), 'never the raw half-slot');
  // non-lab periods never resolve to a session
  const mon8 = snapAt(8, 0);
  assert.equal(E.sessionForSlot(mon8, mon8.next), null);
});

test('theory-only days report zero practicals', () => {
  const tt = defaultTimetable();
  assert.equal(E.labSessionsOfDay('thu', tt.thu).length, 0);
  assert.equal(E.labSessionsOfDay('tue', tt.tue).length, 1);
  assert.equal(E.labSessionsOfDay('wed', tt.wed).length, 1);
  assert.equal(E.labSessionsOfDay('fri', tt.fri).length, 1);
});

test('theory classes are never classified as labs', () => {
  const tt = defaultTimetable();
  for (const day of DAY_KEYS) {
    for (const p of tt[day]) {
      if (p.type === 'theory') {
        assert.ok(!String(p.subject).includes('Lab'), `${day} theory must not look like a lab`);
        assert.ok(!p.groups, `${day} theory has no batches`);
      }
    }
  }
});

test('nextLabFrom scans forward with real dates', () => {
  const tt = defaultTimetable();
  const monday8 = new Date(2024, 0, 1, 8, 0);
  const n1 = E.nextLabFrom(monday8, tt);
  assert.equal(n1.dayKey, 'mon');
  assert.equal(n1.session.start, '11:00');

  const monday17 = new Date(2024, 0, 1, 17, 0);
  const n2 = E.nextLabFrom(monday17, tt);
  assert.equal(n2.dayKey, 'tue');
  assert.equal(n2.session.start, '15:00');
});

/* --------------------------- subject / faculty ---------------------------- */

test('subject summaries aggregate the week', () => {
  const subs = E.subjectSummaries(defaultTimetable());
  const phy = subs.find((s) => s.code === 'PHY');
  assert.ok(phy);
  assert.equal(phy.name, 'Physics');
  assert.ok(phy.faculty.includes('DA'));
  assert.ok(phy.faculty.includes('AB'));
  assert.ok(phy.slots.length >= 6);
  const lunch = subs.find((s) => s.code === 'LUNCH');
  assert.equal(lunch, undefined, 'lunch is not a subject');
});

test('faculty summaries map initials to slots', () => {
  const facs = E.facultySummaries(defaultTimetable());
  const da = facs.find((f) => f.initials === 'DA');
  assert.ok(da);
  assert.ok(da.subjects.includes('Physics'));
  assert.ok(da.slots.length >= 4);
  const ab = facs.find((f) => f.initials === 'AB');
  assert.ok(ab, 'lab faculty AB is listed');
  assert.ok(ab.slots.every((s) => s.isLab));
});

/* ----------------------------- reminder builds ---------------------------- */

test('class reminders cover all offsets with spec-matching copy', () => {
  const date = new Date(2024, 0, 1); // Monday
  const items = E.buildClassReminders(date, defaultTimetable().mon, [30, 15, 5, 0]);
  assert.equal(items.length, 8 * 4);

  const fifteen = items.find((i) => i.body === 'Your Physics class starts in 15 minutes.');
  assert.ok(fifteen, '30/15/5/0 produce the spec example for Physics');
  assert.match(fifteen.key, /^cls\|2024-01-01\|/);

  const five = items.find((i) => i.key.endsWith('|5'));
  assert.match(five.body, /Your next class is .+\. Get ready!/);

  const atStart = items.find((i) => i.key.endsWith('|0'));
  assert.match(atStart.body, /starting now/);

  // keys are unique → de-duplication is possible
  assert.equal(new Set(items.map((i) => i.key)).size, items.length);
});

test('class reminders fire at the right instants', () => {
  const date = new Date(2024, 0, 1);
  const items = E.buildClassReminders(date, defaultTimetable().mon, [30, 0]);
  const first = items.find((i) => i.key === 'cls|2024-01-01|mon-1|30');
  assert.equal(first.at, new Date(2024, 0, 1, 8, 30).getTime());
  const start = items.find((i) => i.key === 'cls|2024-01-01|mon-1|0');
  assert.equal(start.at, new Date(2024, 0, 1, 9, 0).getTime());
});

test('lab reminders match the spec messages', () => {
  const date = new Date(2024, 0, 1); // Monday has one practical
  const items = E.buildLabReminders(date, defaultTimetable().mon, { enabled: false });
  const eve = items.find((i) => i.key.startsWith('labe|'));
  assert.equal(eve.body, 'Reminder: Tomorrow you have a practical laboratory.');
  assert.equal(eve.at, new Date(2023, 11, 31, 19, 0).getTime()); // Sunday 19:00
  const morning = items.find((i) => i.key.startsWith('labt|'));
  assert.equal(morning.at, new Date(2024, 0, 1, 7, 30).getTime());
  assert.match(morning.body, /Today you have 1 laboratory session/);

  const wed = E.buildLabReminders(new Date(2024, 0, 3), defaultTimetable().wed, { enabled: false });
  assert.equal(wed.length, 2);
});

test('lab reminders are suppressed on holidays', () => {
  const holiday = { enabled: true, date: '2024-01-01' };
  const items = E.buildLabReminders(new Date(2024, 0, 1), defaultTimetable().mon, holiday);
  assert.equal(items.length, 0);
});

test('custom reminder occurrences parse to local epochs', () => {
  const at = E.customReminderOccurrence({ date: '2026-12-15', time: '18:30' });
  assert.equal(at, new Date(2026, 11, 15, 18, 30).getTime());
  assert.equal(E.customReminderOccurrence({ date: 'bad', time: '18:30' }), null);
  assert.equal(E.customReminderOccurrence(null), null);
});

/* -------------------------------- store ----------------------------------- */

test('store falls back to defaults without storage', () => {
  const s = new Store();
  assert.equal(s.settings.enabled, DEFAULT_SETTINGS.enabled);
  assert.deepEqual(Object.keys(s.timetable).sort(), [...DAY_KEYS].sort());
  assert.equal(s.history.length, 0);
});

test('sanitizeTimetable drops invalid rows and keeps valid ones', () => {
  const cleaned = sanitizeTimetable({
    mon: [
      { start: '09:00', end: '10:00', type: 'theory', subject: 'X', faculty: 'Y' },
      { start: '9am', end: '10:00', type: 'theory', subject: 'BAD' },
      null,
      { start: '11:00', end: '12:00', type: 'hacked', subject: 'Z' },
    ],
  });
  assert.equal(cleaned.mon.length, 2);
  assert.equal(cleaned.mon[0].start, '09:00');
  assert.equal(cleaned.mon[1].type, 'theory', 'unknown types fall back to theory');
  // untouched days keep the college default
  assert.equal(cleaned.fri.length, 9);
});

test('fired-key set prunes itself', () => {
  const s = new Store();
  for (let i = 0; i < 450; i++) s.markFired(`k${i}`);
  const count = Object.keys(s.state.fired).length;
  assert.ok(count <= 400, `expected pruning, got ${count}`);
  assert.equal(s.isFired('k449'), true);
});

test('subjectName falls back to the code', () => {
  assert.equal(subjectName('PHY'), 'Physics');
  assert.equal(subjectName('BCEM'), 'BCEM');
});

test('default timetable deep-clone does not alias shared state', () => {
  const a = defaultTimetable();
  const b = defaultTimetable();
  a.mon[0].subject = 'MUTATED';
  a.mon[2].groups[0].batch = 'B9';
  assert.equal(b.mon[0].subject, 'BCEM');
  assert.equal(b.mon[2].groups[0].batch, 'B1');
  assert.equal(DEFAULT_TIMETABLE.mon[0].subject, 'BCEM');
});
