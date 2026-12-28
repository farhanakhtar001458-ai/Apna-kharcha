# Smart Class — Attendance Test Results

**Date:** 2026-12-15  
**Runner:** Node.js `v22.22.3` (`node --test`)

## Summary
- **Syntax checks (`node --check`):** PASSED (`attendance-engine.js`, `attendance-store.js`, `attendance-ui.js`, `app.js`).
- **Unit tests (`node --test`):** **50 / 50 PASSED** (35 existing timetable/engine tests + 15 new attendance engine tests).

## Attendance Unit Test Coverage
1. Inside campus for >= min dwell → `PRESENT` (`INSIDE_CAMPUS`, `VERIFIED`)
2. Outside campus for entire class → `ABSENT`
3. Mid-class entry with sufficient dwell → `PRESENT` with `lateMinutes`
4. Early exit → records `earlyExitMinutes`
5. Arrival after grace period → `lateMinutes > 0`
6. GPS disabled → `UNVERIFIED` (never `ABSENT`)
7. Permission denied → `UNVERIFIED`
8. Poor GPS accuracy (> threshold) → `UNVERIFIED` (`LOW_ACCURACY`)
9. Mock location → `UNVERIFIED` (`isMock: true`, `MOCK_DETECTED`)
10. Unconfigured polygon → `UNVERIFIED` (`NO_POLYGON`)
11. Ray-casting polygon check & GeoJSON parser
12. Deterministic unique record IDs (duplicate prevention)
13. `deriveSubjects()` imports directly from `defaultTimetable()`
14. Monthly report & subject summary calculations (including previous-month delta)
15. `Asia/Kolkata` (IST) UTC midnight rollover

## Pending (Requires Browser / Physical Android Device)
- Interactive UI smoke tests (`npm run smoke`, `npm run smoke:dist`) once `jsdom` + `esbuild` are installed.
- Physical Android device testing for foreground/background location permissions, Doze behavior, and reboot recovery.
