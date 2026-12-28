/* ==========================================================================
   Smart Class — persistent Attendance store (localStorage).
   Uses its own key (`smartclass.attendance.v1`) so existing timetable and
   reminder data (`smartclass.v1`) can never be overwritten or corrupted.
   ========================================================================== */

import {
  DEFAULT_POLICY,
  STATUS,
  isValidPolygon,
  makeRecordId,
} from './attendance-engine.js';

const KEY = 'smartclass.attendance.v1';
const MAX_EVENTS = 500;
const MAX_AUDIT = 300;

function freshState() {
  return {
    version: 1,
    userId: 'local',
    campus: {
      collegeName: 'Sagar Institute of Research and Technology (SIRT), Bhopal',
      approxAreaSqFt: 1100000,
      polygonConfigured: false,
      vertices: [],
      updatedAt: null,
      source: 'USER_CONFIGURED',
    },
    policy: { ...DEFAULT_POLICY },
    records: {},      // id -> record (unique per userId::date::scheduleId)
    events: [],       // recent geofence/fix samples
    auditLog: [],     // immutable manual correction entries
    monitoringEnabled: false,
  };
}

function safeParse(raw) {
  try { return JSON.parse(raw); } catch { return null; }
}

export class AttendanceStore {
  constructor() {
    this.state = freshState();
    this.lastError = null;
    this._load();
  }

  _load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch { this.lastError = 'Storage unavailable'; return; }
    if (!raw) return;
    const parsed = safeParse(raw);
    if (!parsed || parsed.version !== 1) {
      this.lastError = 'Attendance data unreadable — using defaults';
      return;
    }
    const base = freshState();
    const vertices = Array.isArray(parsed.campus?.vertices) ? parsed.campus.vertices : [];
    this.state = {
      ...base,
      ...parsed,
      campus: {
        ...base.campus,
        ...(parsed.campus || {}),
        vertices,
        polygonConfigured: isValidPolygon(vertices),
      },
      policy: { ...DEFAULT_POLICY, ...(parsed.policy || {}) },
      records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
      events: Array.isArray(parsed.events) ? parsed.events.slice(-MAX_EVENTS) : [],
      auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog.slice(0, MAX_AUDIT) : [],
      monitoringEnabled: Boolean(parsed.monitoringEnabled),
    };
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
      this.lastError = null;
      return true;
    } catch {
      this.lastError = 'Could not save attendance data';
      return false;
    }
  }

  get campus() { return this.state.campus; }
  get policy() { return this.state.policy; }
  get monitoringEnabled() { return this.state.monitoringEnabled; }
  get allRecords() { return Object.values(this.state.records); }
  get auditLog() { return this.state.auditLog; }
  get events() { return this.state.events; }

  setCampusPolygon(vertices) {
    if (!isValidPolygon(vertices)) return false;
    this.state.campus = {
      ...this.state.campus,
      vertices: vertices.map((v) => ({ lat: Number(v.lat), lng: Number(v.lng) })),
      polygonConfigured: true,
      updatedAt: Date.now(),
    };
    return this.save();
  }

  clearCampusPolygon() {
    this.state.campus = {
      ...this.state.campus,
      vertices: [],
      polygonConfigured: false,
      updatedAt: Date.now(),
    };
    return this.save();
  }

  patchPolicy(patch) {
    this.state.policy = { ...this.state.policy, ...patch };
    return this.save();
  }

  setMonitoringEnabled(on) {
    this.state.monitoringEnabled = Boolean(on);
    return this.save();
  }

  recordFix(fix) {
    if (!fix || !Number.isFinite(Number(fix.timestampMs))) return false;
    const exists = this.state.events.some(
      (e) => e.timestampMs === fix.timestampMs && e.lat === fix.lat && e.lng === fix.lng,
    );
    if (exists) return false;
    this.state.events.push({ ...fix, recordedAt: Date.now() });
    if (this.state.events.length > MAX_EVENTS) {
      this.state.events.splice(0, this.state.events.length - MAX_EVENTS);
    }
    return this.save();
  }

  /**
   * Insert or update an attendance record uniquely keyed by
   * userId::date::scheduleId. Never overwrites a manual correction.
   */
  upsertRecord(entry) {
    const id = makeRecordId(this.state.userId, entry.date, entry.scheduleId);
    const existing = this.state.records[id];
    if (existing?.manualCorrection && !entry.forceManual) return existing;

    const record = {
      id,
      userId: this.state.userId,
      subjectId: entry.subjectId,
      subjectName: entry.subjectName,
      scheduleId: entry.scheduleId,
      date: entry.date,
      scheduledStart: entry.scheduledStart,
      scheduledEnd: entry.scheduledEnd,
      actualVerificationAt: entry.actualVerificationAt ?? existing?.actualVerificationAt ?? null,
      status: entry.status || STATUS.PENDING,
      gpsResult: entry.gpsResult || 'UNAVAILABLE',
      accuracyM: entry.accuracyM ?? null,
      geofenceResult: entry.geofenceResult || 'NOT_EVALUATED',
      isMock: Boolean(entry.isMock),
      entryAt: entry.entryAt ?? existing?.entryAt ?? null,
      exitAt: entry.exitAt ?? existing?.exitAt ?? null,
      lateMinutes: Number(entry.lateMinutes || 0),
      earlyExitMinutes: Number(entry.earlyExitMinutes || 0),
      manualCorrection: entry.manualCorrection ?? existing?.manualCorrection ?? null,
      createdAt: existing?.createdAt || Date.now(),
    };
    this.state.records[id] = record;
    this.save();
    return record;
  }

  /** Manually override a slot's attendance status and append an audit entry. */
  manualOverride(slotMeta, newStatus, reason = '') {
    const allowed = Object.values(STATUS);
    if (!allowed.includes(newStatus)) return null;
    const id = makeRecordId(this.state.userId, slotMeta.date, slotMeta.scheduleId);
    const existing = this.state.records[id];
    const previousStatus = existing?.status || STATUS.PENDING;
    const at = Date.now();
    const cleanReason = String(reason || '').trim().slice(0, 160);

    const record = this.upsertRecord({
      ...slotMeta,
      status: newStatus,
      gpsResult: existing?.gpsResult || 'MANUAL',
      geofenceResult: 'MANUAL_OVERRIDE',
      actualVerificationAt: at,
      manualCorrection: { previousStatus, newStatus, reason: cleanReason, at },
      forceManual: true,
    });

    this.state.auditLog.unshift({
      id: `aud-${at.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      recordId: id,
      previousStatus,
      newStatus,
      reason: cleanReason,
      at,
    });
    if (this.state.auditLog.length > MAX_AUDIT) this.state.auditLog.length = MAX_AUDIT;
    this.save();
    return record;
  }
}
