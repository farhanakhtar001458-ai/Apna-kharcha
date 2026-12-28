# Smart Class — Attendance Testing Plan

**Date:** 2026-12-15

## 1. Automated Unit Test Matrix (`smartclass/test/attendance.test.js`)

| # | Scenario | Expected Result |
|---|---|---|
| 1 | Student inside campus polygon for >= min dwell time | `PRESENT`, `gpsResult: INSIDE_CAMPUS`, `geofenceResult: VERIFIED` |
| 2 | Student outside campus polygon for entire class | `ABSENT` (if policy enabled) or `UNVERIFIED`, `gpsResult: OUTSIDE_CAMPUS` |
| 3 | Student enters campus mid-class and stays >= min dwell | `PRESENT`, `entryAt` recorded, `lateMinutes` calculated |
| 4 | Student leaves campus early before class ends | `earlyExitMinutes` recorded; status follows dwell threshold |
| 5 | Student arrives after grace period | `lateMinutes > 0`, still verified if dwell threshold met |
| 6 | Student misses scheduled class entirely | `ABSENT` after slot end when outside campus |
| 7 | GPS disabled | `UNVERIFIED` (never `ABSENT`) |
| 8 | Location permission denied | `UNVERIFIED` with clear permission status |
| 9 | Background monitoring event sequence | Dwell accumulates cleanly across periodic fixes |
| 10 | Device restart / state reload | Persisted records & config survive reload with zero duplicates |
| 11 | Internet unavailable (offline) | Local polygon math & `localStorage` work identically |
| 12 | Duplicate attendance prevention | Same `userId::date::scheduleId` never creates a second record |
| 13 | Multiple subjects in one day | Independent records per slot; merged labs count as one session |
| 14 | Monthly attendance calculations | Accurate totals, percentages, and previous-month delta |
| 15 | Timetable changes | New/renamed subjects reflected automatically; old records preserved |
| 16 | Poor GPS accuracy (> `maxAccuracyMeters`) | `UNVERIFIED`, `gpsResult: LOW_ACCURACY` |
| 17 | Timezone edge cases (`Asia/Kolkata`, UTC+05:30) | Date boundary & `HH:MM` slots resolve consistently in IST |

## 2. Smoke & Regression Tests

- `npm run check` — syntax check across all JS modules.
- `npm test` — existing 35 timetable/engine tests + new attendance unit tests.
- `npm run smoke` — existing 36 jsdom UI checks + Attendance tab render checks.
- `npm run build` — production `esbuild` bundle succeeds cleanly.
- `npm run smoke:dist` — built bundle boots and passes all 9 checks.

## 3. Real-Device Android Verification Checklist

*(Must be executed on a physical Android phone — cannot be substituted by emulator alone.)*

- [ ] Foreground location permission prompt (`ACCESS_FINE_LOCATION`) and denial fallback.
- [ ] Background location permission prompt (`ACCESS_BACKGROUND_LOCATION`) on Android 10–14.
- [ ] Interactive campus polygon configuration with real SIRT Bhopal vertices.
- [ ] Walk inside/outside boundary during a scheduled slot and confirm status transitions.
- [ ] Battery optimization guidance link opens system settings.
- [ ] Reboot device with monitoring enabled and confirm recovery notification/state.
- [ ] Verify 120 FPS smooth scrolling and existing Home/Week/Labs/Alerts/Settings screens.
