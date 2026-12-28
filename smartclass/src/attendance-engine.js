/* ==========================================================================
   Smart Class — pure Attendance & Geofencing Engine.
   College: Sagar Institute of Research and Technology (SIRT), Bhopal.

   Everything here is deterministic, side-effect free, and timezone-aware
   for Asia/Kolkata (IST, UTC+05:30).  No fabricated coordinates or dummy
   records live here.
   ========================================================================== */

import { DAY_KEYS } from '../data/timetable.js';
import { durationMin } from './engine.js';

export const STATUS = Object.freeze({
  PRESENT: 'PRESENT',
  ABSENT: 'ABSENT',
  PENDING: 'PENDING',
  UNVERIFIED: 'UNVERIFIED',
});

export const GPS_RESULT = Object.freeze({
  INSIDE_CAMPUS: 'INSIDE_CAMPUS',
  OUTSIDE_CAMPUS: 'OUTSIDE_CAMPUS',
  LOW_ACCURACY: 'LOW_ACCURACY',
  MOCK_DETECTED: 'MOCK_DETECTED',
  NO_POLYGON: 'NO_POLYGON',
  GPS_DISABLED: 'GPS_DISABLED',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  UNAVAILABLE: 'UNAVAILABLE',
});

export const DEFAULT_POLICY = Object.freeze({
  minDwellMinutes: 15,
  gracePeriodMinutes: 10,
  maxAccuracyMeters: 50,
  autoMarkAbsentAfterEnd: true,
  markLateAfterGrace: true,
  requireBackgroundVerification: false,
});

const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30 (India has no DST)
const NON_CLASS_TYPES = new Set(['lunch', 'break', 'labContd']);

/* ----------------------------- IST date helpers --------------------------- */

/** Convert a Date or epoch ms to YYYY-MM-DD in Asia/Kolkata (IST). */
export function istDateYmd(input = Date.now()) {
  const ms = input instanceof Date ? input.getTime() : Number(input);
  const shifted = new Date(ms + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Return day key ('mon'..'sun') for an IST YYYY-MM-DD string. */
export function dayKeyForYmd(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  const dow = new Date(utc).getUTCDay(); // 0=Sun..6=Sat
  const map = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  return map[dow] || 'sun';
}

/** Epoch ms for a given IST YYYY-MM-DD and HH:MM string. */
export function istSlotMs(ymd, hm) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const [hh, mm] = String(hm).split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm, 0, 0) - IST_OFFSET_MS;
}

/** Deterministic unique key per user + date + scheduled slot. */
export function makeRecordId(userId, dateYmd, scheduleId) {
  return `${userId || 'local'}::${dateYmd}::${scheduleId}`;
}

/* ----------------------------- polygon geometry --------------------------- */

export function isValidPolygon(vertices) {
  if (!Array.isArray(vertices) || vertices.length < 3) return false;
  return vertices.every(
    (v) => v && Number.isFinite(Number(v.lat)) && Number.isFinite(Number(v.lng))
      && Math.abs(Number(v.lat)) <= 90 && Math.abs(Number(v.lng)) <= 180,
  );
}

/**
 * Ray-casting point-in-polygon check (never uses circular radius).
 * @param {{lat:number, lng:number}} point
 * @param {Array<{lat:number, lng:number}>} vertices
 */
export function pointInPolygon(point, vertices) {
  if (!point || !Number.isFinite(Number(point.lat)) || !Number.isFinite(Number(point.lng))) return false;
  if (!isValidPolygon(vertices)) return false;
  const x = Number(point.lng);
  const y = Number(point.lat);
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const xi = Number(vertices[i].lng);
    const yi = Number(vertices[i].lat);
    const xj = Number(vertices[j].lng);
    const yj = Number(vertices[j].lat);
    const intersect = ((yi > y) !== (yj > y))
      && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Parse a GeoJSON Polygon/Feature or raw [{lat,lng}] array into vertices. */
export function parsePolygonInput(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch { return { ok: false, error: 'Invalid JSON' }; }
  }
  if (Array.isArray(obj)) {
    const verts = obj.map((p) => Array.isArray(p)
      ? { lat: Number(p[1]), lng: Number(p[0]) }
      : { lat: Number(p?.lat), lng: Number(p?.lng) });
    if (!isValidPolygon(verts)) return { ok: false, error: 'Need at least 3 valid {lat, lng} points' };
    return { ok: true, vertices: verts };
  }
  const geom = obj?.type === 'Feature' ? obj.geometry : obj;
  if (geom?.type === 'Polygon' && Array.isArray(geom.coordinates?.[0])) {
    const ring = geom.coordinates[0];
    const verts = ring.map(([lng, lat]) => ({ lat: Number(lat), lng: Number(lng) }));
    if (verts.length > 3 && verts[0].lat === verts[verts.length - 1].lat && verts[0].lng === verts[verts.length - 1].lng) {
      verts.pop();
    }
    if (!isValidPolygon(verts)) return { ok: false, error: 'GeoJSON Polygon ring has invalid coordinates' };
    return { ok: true, vertices: verts };
  }
  return { ok: false, error: 'Expected GeoJSON Polygon or array of {lat, lng} points' };
}

/* ----------------------------- fix validation ----------------------------- */

export function evaluateCampusFix(fix, vertices, policy = DEFAULT_POLICY) {
  if (!isValidPolygon(vertices)) {
    return { gpsResult: GPS_RESULT.NO_POLYGON, inside: false, confident: false, accuracyM: null, isMock: false };
  }
  if (!fix) {
    return { gpsResult: GPS_RESULT.UNAVAILABLE, inside: false, confident: false, accuracyM: null, isMock: false };
  }
  if (fix.error === 'GPS_DISABLED') {
    return { gpsResult: GPS_RESULT.GPS_DISABLED, inside: false, confident: false, accuracyM: null, isMock: false };
  }
  if (fix.error === 'PERMISSION_DENIED') {
    return { gpsResult: GPS_RESULT.PERMISSION_DENIED, inside: false, confident: false, accuracyM: null, isMock: false };
  }
  if (fix.error || !Number.isFinite(Number(fix.lat)) || !Number.isFinite(Number(fix.lng))) {
    return { gpsResult: GPS_RESULT.UNAVAILABLE, inside: false, confident: false, accuracyM: null, isMock: false };
  }
  const accuracyM = Number.isFinite(Number(fix.accuracyM)) ? Number(fix.accuracyM) : Infinity;
  const maxAcc = Number(policy?.maxAccuracyMeters ?? DEFAULT_POLICY.maxAccuracyMeters);
  if (fix.isMock) {
    return { gpsResult: GPS_RESULT.MOCK_DETECTED, inside: false, confident: false, accuracyM, isMock: true };
  }
  if (accuracyM > maxAcc) {
    return { gpsResult: GPS_RESULT.LOW_ACCURACY, inside: false, confident: false, accuracyM, isMock: false };
  }
  const inside = pointInPolygon(fix, vertices);
  return {
    gpsResult: inside ? GPS_RESULT.INSIDE_CAMPUS : GPS_RESULT.OUTSIDE_CAMPUS,
    inside,
    confident: true,
    accuracyM,
    isMock: false,
  };
}

/* --------------------------- timetable projection ------------------------- */

/** Return schedulable class slots for a day, merging lab + labContd pairs. */
export function scheduledClassesForDay(timetable, dayKey) {
  const list = timetable?.[dayKey];
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const slot = list[i];
    if (!slot || NON_CLASS_TYPES.has(slot.type)) continue;
    let end = slot.end;
    if (slot.type === 'lab' && list[i + 1]?.type === 'labContd') {
      end = list[i + 1].end;
    }
    const subjectName = slot.subject
      || (Array.isArray(slot.groups) && slot.groups.length
        ? slot.groups.map((g) => g.subject).filter(Boolean).join(' / ')
        : 'Class');
    out.push({
      scheduleId: slot.id || `${dayKey}-${i + 1}`,
      subjectId: subjectName.toUpperCase().replace(/\s+/g, '-').slice(0, 32),
      subjectName,
      type: slot.type,
      start: slot.start,
      end,
      durationMin: durationMin(slot.start, end),
      faculty: slot.faculty || null,
      groups: slot.groups || null,
    });
  }
  return out;
}

/** Derive unique subjects directly from the existing timetable (no duplicates). */
export function deriveSubjects(timetable) {
  const map = new Map();
  for (const day of DAY_KEYS) {
    for (const cls of scheduledClassesForDay(timetable, day)) {
      if (!map.has(cls.subjectId)) {
        map.set(cls.subjectId, {
          subjectId: cls.subjectId,
          subjectName: cls.subjectName,
          type: cls.type,
          weeklySlots: 0,
        });
      }
      map.get(cls.subjectId).weeklySlots += 1;
    }
  }
  return Array.from(map.values()).sort((a, b) => a.subjectName.localeCompare(b.subjectName));
}

/* ----------------------------- status resolution -------------------------- */

/**
 * Evaluate a scheduled slot against a list of timestamped campus fixes.
 * Never marks ABSENT due to GPS/permission/polygon/accuracy/mock errors —
 * those always resolve to UNVERIFIED.
 */
export function resolveSlotStatus({
  dateYmd,
  slot,
  fixes = [],
  vertices = [],
  policy = DEFAULT_POLICY,
  nowMs = Date.now(),
}) {
  const startMs = istSlotMs(dateYmd, slot.start);
  const endMs = istSlotMs(dateYmd, slot.end);
  const graceMs = Math.max(0, Number(policy.gracePeriodMinutes ?? DEFAULT_POLICY.gracePeriodMinutes)) * 60_000;
  const minDwellMs = Math.max(1, Number(policy.minDwellMinutes ?? DEFAULT_POLICY.minDwellMinutes)) * 60_000;

  if (!isValidPolygon(vertices)) {
    return {
      status: nowMs < startMs ? STATUS.PENDING : STATUS.UNVERIFIED,
      gpsResult: GPS_RESULT.NO_POLYGON,
      geofenceResult: 'NOT_CONFIGURED',
      entryAt: null,
      exitAt: null,
      dwellMs: 0,
      lateMinutes: 0,
      earlyExitMinutes: 0,
      accuracyM: null,
      isMock: false,
      actualVerificationAt: null,
    };
  }

  const windowStart = startMs - graceMs;
  const relevant = (fixes || [])
    .filter((f) => Number(f?.timestampMs) >= windowStart && Number(f?.timestampMs) <= endMs)
    .sort((a, b) => Number(a.timestampMs) - Number(b.timestampMs));

  if (!relevant.length) {
    return {
      status: nowMs < endMs ? STATUS.PENDING : STATUS.UNVERIFIED,
      gpsResult: GPS_RESULT.UNAVAILABLE,
      geofenceResult: 'NO_FIXES',
      entryAt: null,
      exitAt: null,
      dwellMs: 0,
      lateMinutes: 0,
      earlyExitMinutes: 0,
      accuracyM: null,
      isMock: false,
      actualVerificationAt: null,
    };
  }

  let entryAt = null;
  let exitAt = null;
  let lastInsideAt = null;
  let dwellMs = 0;
  let bestAccuracy = null;
  let sawMock = false;
  let sawHardFailure = false;
  let lastFailureResult = GPS_RESULT.UNAVAILABLE;
  let sawConfidentOutside = false;

  for (let i = 0; i < relevant.length; i++) {
    const f = relevant[i];
    const evalRes = evaluateCampusFix(f, vertices, policy);
    const ts = Number(f.timestampMs);

    if (evalRes.isMock) { sawMock = true; lastFailureResult = GPS_RESULT.MOCK_DETECTED; continue; }
    if (!evalRes.confident) {
      sawHardFailure = true;
      lastFailureResult = evalRes.gpsResult;
      continue;
    }

    if (evalRes.inside) {
      if (entryAt === null) entryAt = ts;
      if (lastInsideAt !== null) {
        dwellMs += Math.max(0, ts - lastInsideAt);
      }
      lastInsideAt = ts;
      if (bestAccuracy === null || evalRes.accuracyM < bestAccuracy) bestAccuracy = evalRes.accuracyM;
    } else {
      sawConfidentOutside = true;
      if (entryAt !== null && exitAt === null) exitAt = ts;
      lastInsideAt = null;
    }
  }

  // If the student was still inside at the last fix and the slot has ended,
  // count dwell through that fix only (never fabricate unseen time).
  const lateMinutes = entryAt !== null && entryAt > startMs + graceMs
    ? Math.round((entryAt - startMs) / 60_000)
    : 0;
  const earlyExitMinutes = exitAt !== null && exitAt < endMs
    ? Math.round((endMs - exitAt) / 60_000)
    : 0;

  if (sawMock) {
    return {
      status: STATUS.UNVERIFIED,
      gpsResult: GPS_RESULT.MOCK_DETECTED,
      geofenceResult: 'FLAGGED_MOCK',
      entryAt,
      exitAt,
      dwellMs,
      lateMinutes,
      earlyExitMinutes,
      accuracyM: bestAccuracy,
      isMock: true,
      actualVerificationAt: null,
    };
  }

  if (entryAt !== null && dwellMs >= minDwellMs) {
    return {
      status: STATUS.PRESENT,
      gpsResult: GPS_RESULT.INSIDE_CAMPUS,
      geofenceResult: 'VERIFIED',
      entryAt,
      exitAt,
      dwellMs,
      lateMinutes,
      earlyExitMinutes,
      accuracyM: bestAccuracy,
      isMock: false,
      actualVerificationAt: entryAt,
    };
  }

  if (nowMs < endMs) {
    return {
      status: STATUS.PENDING,
      gpsResult: sawHardFailure ? lastFailureResult : (entryAt !== null ? GPS_RESULT.INSIDE_CAMPUS : GPS_RESULT.OUTSIDE_CAMPUS),
      geofenceResult: 'IN_PROGRESS',
      entryAt,
      exitAt,
      dwellMs,
      lateMinutes,
      earlyExitMinutes,
      accuracyM: bestAccuracy,
      isMock: false,
      actualVerificationAt: null,
    };
  }

  if (sawHardFailure && !sawConfidentOutside) {
    return {
      status: STATUS.UNVERIFIED,
      gpsResult: lastFailureResult,
      geofenceResult: 'UNVERIFIED_SIGNAL',
      entryAt,
      exitAt,
      dwellMs,
      lateMinutes,
      earlyExitMinutes,
      accuracyM: bestAccuracy,
      isMock: false,
      actualVerificationAt: null,
    };
  }

  if (policy.autoMarkAbsentAfterEnd && sawConfidentOutside && entryAt === null) {
    return {
      status: STATUS.ABSENT,
      gpsResult: GPS_RESULT.OUTSIDE_CAMPUS,
      geofenceResult: 'OUTSIDE',
      entryAt: null,
      exitAt: null,
      dwellMs: 0,
      lateMinutes: 0,
      earlyExitMinutes: 0,
      accuracyM: null,
      isMock: false,
      actualVerificationAt: endMs,
    };
  }

  return {
    status: STATUS.UNVERIFIED,
    gpsResult: entryAt !== null ? GPS_RESULT.INSIDE_CAMPUS : lastFailureResult,
    geofenceResult: 'INSUFFICIENT_DWELL',
    entryAt,
    exitAt,
    dwellMs,
    lateMinutes,
    earlyExitMinutes,
    accuracyM: bestAccuracy,
    isMock: false,
    actualVerificationAt: null,
  };
}

/* ------------------------------- rollups ---------------------------------- */

export function dailyTimeline(dateYmd, timetable, records = []) {
  const dayKey = dayKeyForYmd(dateYmd);
  const classes = scheduledClassesForDay(timetable, dayKey);
  const bySchedule = new Map(
    records.filter((r) => r.date === dateYmd).map((r) => [r.scheduleId, r]),
  );
  return classes.map((cls) => {
    const rec = bySchedule.get(cls.scheduleId) || null;
    return {
      ...cls,
      date: dateYmd,
      record: rec,
      status: rec?.status || STATUS.PENDING,
      gpsResult: rec?.gpsResult || GPS_RESULT.UNAVAILABLE,
      geofenceResult: rec?.geofenceResult || 'NOT_EVALUATED',
      actualVerificationAt: rec?.actualVerificationAt || null,
    };
  });
}

export function subjectSummary(timetable, records = []) {
  const subjects = deriveSubjects(timetable);
  const byId = new Map(subjects.map((s) => [s.subjectId, {
    ...s,
    total: 0,
    present: 0,
    absent: 0,
    unverified: 0,
    pending: 0,
    percentage: 0,
    records: [],
  }]));

  for (const r of records) {
    if (!byId.has(r.subjectId)) {
      byId.set(r.subjectId, {
        subjectId: r.subjectId,
        subjectName: r.subjectName || r.subjectId,
        type: 'theory',
        weeklySlots: 0,
        total: 0,
        present: 0,
        absent: 0,
        unverified: 0,
        pending: 0,
        percentage: 0,
        records: [],
      });
    }
    const row = byId.get(r.subjectId);
    row.records.push(r);
    if (r.status === STATUS.PRESENT) { row.present += 1; row.total += 1; }
    else if (r.status === STATUS.ABSENT) { row.absent += 1; row.total += 1; }
    else if (r.status === STATUS.UNVERIFIED) row.unverified += 1;
    else row.pending += 1;
  }

  for (const row of byId.values()) {
    row.percentage = row.total > 0 ? Math.round((row.present / row.total) * 1000) / 10 : 0;
    row.records.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }

  return Array.from(byId.values()).sort((a, b) => a.subjectName.localeCompare(b.subjectName));
}

export function overallStats(records = []) {
  let present = 0;
  let absent = 0;
  let unverified = 0;
  let pending = 0;
  for (const r of records) {
    if (r.status === STATUS.PRESENT) present += 1;
    else if (r.status === STATUS.ABSENT) absent += 1;
    else if (r.status === STATUS.UNVERIFIED) unverified += 1;
    else pending += 1;
  }
  const total = present + absent;
  return {
    total,
    present,
    absent,
    unverified,
    pending,
    percentage: total > 0 ? Math.round((present / total) * 1000) / 10 : 0,
  };
}

export function monthlyReport(year, month1Based, records = []) {
  const prefix = `${year}-${String(month1Based).padStart(2, '0')}-`;
  const monthRecords = records.filter((r) => String(r.date).startsWith(prefix));
  const stats = overallStats(monthRecords);

  const byDay = {};
  for (const r of monthRecords) {
    if (!byDay[r.date]) byDay[r.date] = { present: 0, absent: 0, unverified: 0, pending: 0 };
    if (r.status === STATUS.PRESENT) byDay[r.date].present += 1;
    else if (r.status === STATUS.ABSENT) byDay[r.date].absent += 1;
    else if (r.status === STATUS.UNVERIFIED) byDay[r.date].unverified += 1;
    else byDay[r.date].pending += 1;
  }

  const prevMonth = month1Based === 1 ? 12 : month1Based - 1;
  const prevYear = month1Based === 1 ? year - 1 : year;
  const prevPrefix = `${prevYear}-${String(prevMonth).padStart(2, '0')}-`;
  const prevStats = overallStats(records.filter((r) => String(r.date).startsWith(prevPrefix)));

  return {
    year,
    month: month1Based,
    prefix,
    ...stats,
    byDay,
    deltaPct: stats.total > 0 && prevStats.total > 0
      ? Math.round((stats.percentage - prevStats.percentage) * 10) / 10
      : null,
    prevPercentage: prevStats.total > 0 ? prevStats.percentage : null,
  };
}
