# Smart Class — Attendance Implementation Plan

**Date:** 2026-12-15  
**Target:** Sagar Institute of Research and Technology (SIRT), Bhopal  
**Rule:** Preserve all existing Smart Class UI, theme, timetable, reminders, and 120 FPS optimizations.

---

## Guiding Principles

1. **Zero regression** on existing Home, Week, Labs, Alerts, Settings screens and reminder engine.
2. **Single source of truth:** Import subjects and scheduled classes dynamically from `store.timetable` via `engine.js` — never maintain a duplicate subject list.
3. **No fabricated data:** Never invent SIRT campus GPS coordinates or dummy attendance records in production.
4. **Honest status semantics:** `PRESENT`, `ABSENT`, `PENDING`, `UNVERIFIED`. GPS/network failures always produce `UNVERIFIED`, never `ABSENT`.
5. **Local-first & non-destructive:** Store attendance in a dedicated `localStorage` key (`smartclass.attendance.v1`) so existing `smartclass.v1` data cannot be corrupted or wiped.

---

## Phased Delivery Breakdown

### Phase 1 — Audit & Architecture (COMPLETE)
- Inspect repo, Android shell, storage, timetable, CI.
- Produce `PROJECT_AUDIT.md`, `ATTENDANCE_IMPLEMENTATION_PLAN.md`, `ATTENDANCE_ARCHITECTURE.md`, `TESTING_PLAN.md`.

### Phase 2 — Pure Attendance Engine & Store (Web Core)
- `smartclass/src/attendance-engine.js`:
  - `deriveSubjects(timetable)` — unique subject list from `store.timetable` (including merged labs).
  - `pointInPolygon(point, polygon)` — ray-casting check (never circular radius).
  - `evaluateCampusFix(fix, polygon, config)` — accuracy threshold, mock-location flag, inside/outside/low-confidence.
  - `resolveSlotStatus(events, slot, policy)` — dwell time, grace period, late arrival, early departure, `PRESENT` / `ABSENT` / `PENDING` / `UNVERIFIED`.
  - `dailyTimeline(dateYmd, timetable, records)`
  - `subjectSummary(records, timetable)`
  - `monthlyReport(year, month, records, timetable)` + previous month delta.
  - Timezone helpers locked to `Asia/Kolkata` (IST, UTC+05:30).
- `smartclass/src/attendance-store.js`:
  - Dedicated key `smartclass.attendance.v1` with versioned schema.
  - Unique record key: `${userId}::${dateYmd}::${scheduleId}`.
  - Audit log for manual corrections (`previousStatus`, `newStatus`, `reason`, `at`).
  - Geofence polygon configuration (empty/unconfigured by default until user sets real coordinates).
  - Policy settings (min dwell minutes, grace period minutes, max acceptable accuracy meters, auto-mark absent toggle).

### Phase 3 — Attendance UI Module (Preserving Liquid Glass Design)
- Add 6th tab **Attendance** to `.tabbar` in `index.html` using existing icon/label styling and compositor-only transitions.
- Sub-views inside Attendance using existing `.segmented` control:
  - **Overview (Dashboard):** Overall %, today's total/attended/missed/present/absent, live campus status pill, subject-wise summary cards, monthly summary.
  - **Subjects:** Imported directly from timetable, total/present/absent/%, drill-down to monthly history and individual records with manual override sheet.
  - **Daily:** Timeline for selected date with subject, start–end time, status badge (`PRESENT`/`ABSENT`/`PENDING`/`UNVERIFIED`), mark time, campus verification label.
  - **Monthly:** Calendar grid with present/absent/unverified indicators, month navigation (`Prev`/`Next`), subject-wise breakdown, previous month comparison.
  - **Map & Boundary:** Interactive campus boundary viewer/editor (GeoJSON/vertex entry, accuracy circle, inside/outside badge, monitoring toggle, permission education, disclaimer).

### Phase 4 — Android Native GPS & Background Bridge
- Extend `AndroidManifest.xml` with `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `RECEIVE_BOOT_COMPLETED`, `INTERNET`.
- Add `LocationBridge` methods on `window.SmartClassAndroid`:
  - `getLocationPermissionState()`
  - `requestLocationPermission()`
  - `requestBackgroundLocationPermission()`
  - `getCurrentCampusFix()` (JSON: `lat`, `lng`, `accuracyM`, `isMock`, `timestampMs`, `provider`, `error`)
  - `startGeofenceMonitoring()` / `stopGeofenceMonitoring()`
  - `isMonitoringActive()`
  - `openBatteryOptimizationSettings()`
- Implement lightweight `GeofenceService` / `BootReceiver` using standard Android `LocationManager` (no Play Services required, keeps APK small and CI fast).
- Persist monitoring config in `SharedPreferences` so reboot recovery can resume when permitted.

### Phase 5 — Testing & Verification
- Add `smartclass/test/attendance.test.js` covering all 17 required scenarios from `TESTING_PLAN.md`.
- Update `smartclass/scripts/smoke.mjs` to verify the new Attendance tab renders and never breaks existing tabs.
- Run `npm run check`, `npm test`, `npm run smoke`, `npm run build`, `npm run smoke:dist`.

### Phase 6 — Build, CI & Delivery Docs
- Verify GitHub Actions builds both web bundle and Android APK cleanly.
- Produce `DEVELOPMENT_STATUS.md`, `ATTENDANCE_SETUP.md`, `ATTENDANCE_TEST_RESULTS.md`, `BUILD_INSTRUCTIONS.md`.
