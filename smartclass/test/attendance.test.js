import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS,
  GPS_RESULT,
  DEFAULT_POLICY,
  pointInPolygon,
  parsePolygonInput,
  evaluateCampusFix,
  resolveSlotStatus,
  deriveSubjects,
  monthlyReport,
  subjectSummary,
  istSlotMs,
  istDateYmd,
  makeRecordId,
} from '../src/attendance-engine.js';
import { defaultTimetable } from '../data/timetable.js';

// Synthetic test polygon used ONLY inside unit tests (NOT SIRT coordinates).
const TEST_POLY = [
  { lat: 23.0, lng: 77.0 },
  { lat: 23.0, lng: 77.01 },
  { lat: 23.01, lng: 77.01 },
  { lat: 23.01, lng: 77.0 },
];
const INSIDE = { lat: 23.005, lng: 77.005 };
const OUTSIDE = { lat: 23.02, lng: 77.02 };
const DATE = '2026-12-15';
const SLOT = { scheduleId: 'mon-1', subjectId: 'SUB-1', subjectName: 'Math', start: '09:30', end: '10:20' };

const at = (hm) => istSlotMs(DATE, hm);
const fix = (pt, hm, extra = {}) => ({ ...pt, accuracyM: 12, isMock: false, timestampMs: at(hm), ...extra });

test('1. inside campus for >= min dwell -> PRESENT', () => {
  const res = resolveSlotStatus({
    dateYmd: DATE,
    slot: SLOT,
    vertices: TEST_POLY,
    policy: { ...DEFAULT_POLICY, minDwellMinutes: 15 },
    fixes: [fix(INSIDE, '09:30'), fix(INSIDE, '09:50')],
    nowMs: at('10:30'),
  });
  assert.equal(res.status, STATUS.PRESENT);
  assert.equal(res.gpsResult, GPS_RESULT.INSIDE_CAMPUS);
  assert.equal(res.geofenceResult, 'VERIFIED');
});

test('2. outside campus for entire class -> ABSENT', () => {
  const res = resolveSlotStatus({
    dateYmd: DATE,
    slot: SLOT,
    vertices: TEST_POLY,
    fixes: [fix(OUTSIDE, '09:30'), fix(OUTSIDE, '10:15')],
    nowMs: at('10:30'),
  });
  assert.equal(res.status, STATUS.ABSENT);
  assert.equal(res.gpsResult, GPS_RESULT.OUTSIDE_CAMPUS);
});

test('3. enters campus mid-class and stays >= min dwell -> PRESENT with lateMinutes', () => {
  const res = resolveSlotStatus({
    dateYmd: DATE,
    slot: SLOT,
    vertices: TEST_POLY,
    fixes: [fix(OUTSIDE, '09:30'), fix(INSIDE, '09:45'), fix(INSIDE, '10:05')],
    nowMs: at('10:30'),
  });
  assert.equal(res.status, STATUS.PRESENT);
  assert.equal(res.lateMinutes, 15);
});

test('4. leaves campus early -> records earlyExitMinutes', () => {
  const res = resolveSlotStatus({
    dateYmd: DATE,
    slot: SLOT,
    vertices: TEST_POLY,
    fixes: [fix(INSIDE, '09:30'), fix(INSIDE, '09:50'), fix(OUTSIDE, '10:00')],
    nowMs: at('10:30'),
  });
  assert.equal(res.status, STATUS.PRESENT);
  assert.equal(res.earlyExitMinutes, 20);
});

test('5. arrives after grace period -> lateMinutes > 0', () => {
  const res = resolveSlotStatus({
    dateYmd: DATE,
    slot: SLOT,
    vertices: TEST_POLY,
    policy: { ...DEFAULT_POLICY, gracePeriodMinutes: 5, minDwellMinutes: 10 },
    fixes: [fix(INSIDE, '09:42'), fix(INSIDE, '09:55')],
    nowMs: at('10:30'),
  });
  assert.equal(res.status, STATUS.PRESENT);
  assert.ok(res.lateMinutes >= 12);
});

test('6. GPS disabled -> UNVERIFIED (never ABSENT)', () => {
  const res = resolveSlotStatus({
    dateYmd: DATE,
    slot: SLOT,
    vertices: TEST_POLY,
    fixes: [{ error: 'GPS_DISABLED', timestampMs: at('09:40') }],
    nowMs: at('10:30'),
  });
  assert.equal(res.status, STATUS.UNVERIFIED);
  assert.equal(res.gpsResult, GPS_RESULT.GPS_DISABLED);
});

test('7. permission denied -> UNVERIFIED', () => {
  const ev = evaluateCampusFix({ error: 'PERMISSION_DENIED' }, TEST_POLY);
  assert.equal(ev.gpsResult, GPS_RESULT.PERMISSION_DENIED);
  assert.equal(ev.confident, false);
});

test('8. poor GPS accuracy -> UNVERIFIED', () => {
  const res = resolveSlotStatus({
    dateYmd: DATE,
    slot: SLOT,
    vertices: TEST_POLY,
    policy: { ...DEFAULT_POLICY, maxAccuracyMeters: 40 },
    fixes: [fix(INSIDE, '09:35', { accuracyM: 120 })],
    nowMs: at('10:30'),
  });
  assert.equal(res.status, STATUS.UNVERIFIED);
  assert.equal(res.gpsResult, GPS_RESULT.LOW_ACCURACY);
});

test('9. mock location -> UNVERIFIED and flagged', () => {
  const res = resolveSlotStatus({
    dateYmd: DATE,
    slot: SLOT,
    vertices: TEST_POLY,
    fixes: [fix(INSIDE, '09:35', { isMock: true }), fix(INSIDE, '09:55', { isMock: true })],
    nowMs: at('10:30'),
  });
  assert.equal(res.status, STATUS.UNVERIFIED);
  assert.equal(res.isMock, true);
  assert.equal(res.gpsResult, GPS_RESULT.MOCK_DETECTED);
});

test('10. unconfigured polygon -> NO_POLYGON, never ABSENT', () => {
  const res = resolveSlotStatus({
    dateYmd: DATE,
    slot: SLOT,
    vertices: [],
    fixes: [fix(OUTSIDE, '09:35')],
    nowMs: at('10:30'),
  });
  assert.equal(res.status, STATUS.UNVERIFIED);
  assert.equal(res.gpsResult, GPS_RESULT.NO_POLYGON);
});

test('11. polygon ray-casting & GeoJSON parser', () => {
  assert.equal(pointInPolygon(INSIDE, TEST_POLY), true);
  assert.equal(pointInPolygon(OUTSIDE, TEST_POLY), false);
  const parsed = parsePolygonInput({
    type: 'Polygon',
    coordinates: [[[77.0, 23.0], [77.01, 23.0], [77.01, 23.01], [77.0, 23.01], [77.0, 23.0]]],
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.vertices.length, 4);
});

test('12. duplicate record ID is deterministic', () => {
  assert.equal(makeRecordId('u1', '2026-12-15', 'mon-1'), makeRecordId('u1', '2026-12-15', 'mon-1'));
});

test('13. deriveSubjects imports directly from existing timetable', () => {
  const subjects = deriveSubjects(defaultTimetable());
  assert.ok(subjects.length > 0);
  const ids = new Set(subjects.map((s) => s.subjectId));
  assert.equal(ids.size, subjects.length);
});

test('14. monthly report & subject summary calculations', () => {
  const records = [
    { date: '2026-11-10', subjectId: 'A', subjectName: 'A', status: STATUS.PRESENT },
    { date: '2026-12-01', subjectId: 'A', subjectName: 'A', status: STATUS.PRESENT },
    { date: '2026-12-02', subjectId: 'A', subjectName: 'A', status: STATUS.ABSENT },
  ];
  const rep = monthlyReport(2026, 12, records);
  assert.equal(rep.total, 2);
  assert.equal(rep.present, 1);
  assert.equal(rep.absent, 1);
  assert.equal(rep.percentage, 50);
  assert.equal(rep.deltaPct, -50);

  const sum = subjectSummary({}, records);
  assert.equal(sum[0].percentage, 66.7);
});

test('15. Asia/Kolkata date helper handles UTC midnight rollover', () => {
  // 2026-12-14 20:00 UTC === 2026-12-15 01:30 IST
  const ms = Date.UTC(2026, 11, 14, 20, 0, 0);
  assert.equal(istDateYmd(ms), '2026-12-15');
});
