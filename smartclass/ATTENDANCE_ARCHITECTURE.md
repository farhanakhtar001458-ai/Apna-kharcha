# Smart Class — Attendance Architecture

**Date:** 2026-12-15  
**Target:** Smart Class PWA + Android WebView Shell (`com.smartclass.app`)

---

## 1. High-Level Component Diagram

```text
┌────────────────────────────────────────────────────────────────┐
│                  Smart Class WebView / PWA                     │
│                                                                │
│  data/timetable.js ──► src/engine.js (pure schedule math)      │
│                              │                                 │
│                              ▼                                 │
│  src/store.js ───────► src/attendance-engine.js (pure logic)   │
│  (smartclass.v1)         • point-in-polygon (ray casting)      │
│                          • accuracy + mock validation          │
│                          • dwell / grace / late / early rules  │
│                          • daily / subject / monthly rollups   │
│                          • Asia/Kolkata timezone helpers       │
│                              │                                 │
│                              ▼                                 │
│                  src/attendance-store.js                       │
│                  (smartclass.attendance.v1)                    │
│                  • unique records (userId::date::scheduleId)   │
│                  • campus polygon vertices + policy config     │
│                  • geofence entry/exit events (deduped)        │
│                  • manual correction audit log                 │
│                              │                                 │
│                              ▼                                 │
│                     src/app.js (Attendance tab)                │
│         Overview · Subjects · Daily · Monthly · Map/Setup      │
└──────────────────────────────┬─────────────────────────────────┘
                               │ window.SmartClassAndroid
                               ▼
┌────────────────────────────────────────────────────────────────┐
│              Android Native Shell (Java, minSdk 26)            │
│                                                                │
│  MainActivity.java  ──► existing notify() + new location API   │
│  GeofenceService.java ──► foreground service (battery-aware)   │
│  BootReceiver.java ────► resumes monitoring after reboot       │
│  SharedPreferences ────► polygon, policy, monitoring state     │
└────────────────────────────────────────────────────────────────┘
```

## 2. Data Model (`smartclass.attendance.v1`)

### Attendance Record
```json
{
  "id": "local::2026-12-15::mon-1",
  "userId": "local",
  "subjectId": "EC-501",
  "subjectName": "Microprocessors",
  "scheduleId": "mon-1",
  "date": "2026-12-15",
  "scheduledStart": "09:30",
  "scheduledEnd": "10:20",
  "actualVerificationAt": 1797307500000,
  "status": "PRESENT",
  "gpsResult": "INSIDE_CAMPUS",
  "accuracyM": 14.2,
  "geofenceResult": "VERIFIED",
  "isMock": false,
  "entryAt": 1797307200000,
  "exitAt": null,
  "lateMinutes": 0,
  "earlyExitMinutes": 0,
  "manualCorrection": null,
  "createdAt": 1797307500000
}
```

### Campus Configuration
```json
{
  "collegeName": "Sagar Institute of Research and Technology (SIRT), Bhopal",
  "approxAreaSqFt": 1100000,
  "polygonConfigured": false,
  "vertices": [],
  "updatedAt": null,
  "source": "USER_CONFIGURED"
}
```
> **Note:** `vertices` starts **empty** (`polygonConfigured: false`). No fabricated coordinates are ever shipped.

### Attendance Policy
```json
{
  "minDwellMinutes": 15,
  "gracePeriodMinutes": 10,
  "maxAccuracyMeters": 50,
  "autoMarkAbsentAfterEnd": true,
  "markLateAfterGrace": true,
  "requireBackgroundVerification": false
}
```

### Audit Log Entry (Manual Corrections)
```json
{
  "id": "aud-1",
  "recordId": "local::2026-12-15::mon-1",
  "previousStatus": "UNVERIFIED",
  "newStatus": "PRESENT",
  "reason": "GPS signal lost inside lab building",
  "at": 1797311000000
}
```

## 3. Geofencing Algorithm

1. **Polygon check:** Ray-casting point-in-polygon over `config.vertices` (`[{ lat, lng }, ...]`, minimum 3 vertices).
2. **Accuracy gate:** If `fix.accuracyM > policy.maxAccuracyMeters`, result is `LOW_ACCURACY` → status becomes `UNVERIFIED` (never `ABSENT`).
3. **Mock gate:** If `fix.isMock === true`, result is `MOCK_DETECTED` → status becomes `UNVERIFIED` and flagged for review.
4. **Dwell validation:** Accumulate continuous `INSIDE_CAMPUS` time within `[scheduledStart - grace, scheduledEnd]`. Only mark `PRESENT` when `dwellMs >= minDwellMinutes * 60_000`.
5. **Failure safety:** GPS disabled, permission denied, missing polygon, or network/provider error → `UNVERIFIED`.
6. **Duplicate prevention:** Record IDs are deterministic (`${userId}::${date}::${scheduleId}`). Re-evaluating the same slot updates in place only when state legitimately progresses (e.g. `PENDING` → `PRESENT`), never creating duplicates and never overwriting a manual correction.

## 4. Security & Privacy

- All attendance data and location fixes stay **on-device** (`localStorage` + `SharedPreferences`).
- No location history is transmitted to any public server.
- Explicit disclaimer shown in the Attendance UI: *"GPS-based campus presence verification — not official college attendance. Location checks are not tamper-proof."*
- Manual corrections always append to an immutable audit log.
