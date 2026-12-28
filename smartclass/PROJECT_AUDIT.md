# Smart Class — Project Audit (Phase 1)

**Date:** 2026-12-15  
**Target Branch:** `arena/f8519887-apna-kharcha`  
**Target College:** Sagar Institute of Research and Technology (SIRT), Bhopal, Madhya Pradesh, India  
**Status:** Audit complete — **no application code modified yet**.

---

## 1. Repository Layout

The repository root (`farhanakhtar001458-ai/Apna-kharcha`) contains multiple projects (`app/`, `web/`, `carrom/`, `docs/`, `tools/`). The **Smart Class** app lives entirely under `smartclass/`:

| Path | Role |
|---|---|
| `smartclass/index.html` | App shell, topbar (`#greeting`, `#dateLine`, `#clockTime`), floating 5-tab `.tabbar` |
| `smartclass/styles.css` | Complete Liquid Glass design system (dark/light tokens, 120 FPS compositor-only animations, 14px blur cap) |
| `smartclass/data/timetable.js` | Single source of truth for weekly timetable (`DAY_KEYS`, `defaultTimetable()`, `cloneTimetable()`) |
| `smartclass/src/engine.js` | Pure scheduling math (`fmtTime`, `minutesUntil`, `countdownText`, `sessionForSlot`, `labSessionsOf`, `daySnapshot`, `weekLabs`) |
| `smartclass/src/store.js` | `localStorage` persistence under key `smartclass.v1` (`Store` class + `sanitizeTimetable`) |
| `smartclass/src/reminders.js` | Reminder scheduler (`setInterval` + `visibilitychange`), 30/15/5/0 min offsets, dedupe via `fired` map |
| `smartclass/src/app.js` | UI controller, screen registry (`SCREENS`), isolated 1 Hz clock leaf loop, minute-gated `tick()` |
| `smartclass/scripts/build.mjs` | `esbuild` bundler → `dist/index.html`, `dist/app.js`, `dist/smart-class-standalone.html`, `dist/smart-class.zip` |
| `smartclass/scripts/smoke.mjs` | 36 jsdom UI/runtime checks |
| `smartclass/scripts/smoke-dist.mjs` | 9 built-bundle checks |
| `smartclass/test/engine.test.js` | 35 unit tests (`node --test`) |
| `smartclass/android/` | Native Android WebView shell (`com.smartclass.app`, Java, AGP 8.7.3, Gradle 8.9) |
| `.github/workflows/smart-class.yml` | CI pipeline: Node 20 tests + web build + debug APK + GitHub Release `smartclass-v1.0.0` |

## 2. Tech Stack & Dependencies

- **Web layer:** Vanilla ES-module JavaScript, HTML5, CSS3. **Zero runtime npm dependencies.**
- **Build tooling:** `esbuild` (installed on demand in CI via `--no-save`).
- **Testing:** Node built-in test runner (`node --test`) + `jsdom` for smoke tests.
- **Android shell:** Pure Java (`Activity` + `WebView`), `minSdk 26`, `targetSdk 34`, `compileSdk 34`, JDK 17.
- **Android dependencies:** **None** — no AndroidX, no Google Play Services, no WorkManager, no Location Services, no Maps SDK.

## 3. Existing Screens & Navigation

Bottom floating `.tabbar` (`margin-inline: auto`, GPU-promoted via `translateZ(0)`) with **5 tabs**:

1. **Home** (`home`) — Hero live/next class card, countdown, day stats, today's timeline
2. **Week** (`week`) — Day tabs (Mon–Sat), full week schedule, slot editor
3. **Labs** (`labs`) — Merged 90-minute lab sessions, batch badges (`B1`/`B2`)
4. **Alerts** (`alerts`) — Reminder settings, custom reminders, notification history
5. **Settings** (`settings`) — Theme (`auto`/`light`/`dark`), holiday mode, timetable reset, full reset

## 4. Timetable & Reminder System

- Slots are stored per day (`mon`–`sat`) with fields: `id`, `start` (`HH:MM`), `end` (`HH:MM`), `type` (`theory` | `lab` | `labContd` | `lunch` | `library` | `counselling` | `break`), `subject`, `faculty`, `groups[]` (for split-batch labs), `contd`, `note`.
- `engine.js` merges consecutive `lab` + `labContd` slots into a single session (`sessionForSlot`).
- Reminders fire at configurable offsets (`30`, `15`, `5`, `0` min) with deduplication stored in `store.state.fired`.
- On Android, `reminders.js` calls `window.SmartClassAndroid.notify(title, body)` when `window.SmartClassAndroid.isAvailable()` returns `true`.

## 5. Data Storage & Backend Status

- **Storage:** Client-side `localStorage` under a single JSON key `smartclass.v1` (`version: 1`).
- **Backend / Database / Auth:** **None.** There is no server, no SQLite/Room database, no user authentication, and no cloud sync.
- **Important implication:** Any attendance module built without adding a backend will be local-first (`localStorage` + schema migration from `version: 1` → `version: 2`, or a separate `smartclass.attendance.v1` key so existing timetable data is never risked).

## 6. Existing Location Permissions & Map Integrations

- **AndroidManifest.xml:** Only `android.permission.POST_NOTIFICATIONS`.
- **Missing permissions:** `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `RECEIVE_BOOT_COMPLETED`, `INTERNET`.
- **Maps:** No Google Maps, Mapbox, or Leaflet integration exists.

## 7. Potential Conflicts & Technical Limitations

| Area | Finding | Impact / Mitigation |
|---|---|---|
| **Offline WebView** | `smartclass` ships completely offline from `file:///android_asset/web/index.html` | Interactive map tiles need `INTERNET` permission + graceful offline polygon-canvas fallback when offline. |
| **No Play Services / AndroidX** | `android/app/build.gradle` has zero dependencies | Adding Play Services Location, Google Maps, or WorkManager requires adding `dependencies {}` and `INTERNET` in CI. Native Android `LocationManager` + `AlarmManager`/`JobScheduler` can work without Play Services if needed. |
| **Campus Polygon** | Exact SIRT Bhopal boundary coordinates (~11 lakh sq. ft.) are **not** in the repo and must **not** be fabricated | Ship an interactive Campus Boundary Configuration screen where the user can set, import (GeoJSON), or verify polygon vertices on the map. |
| **6-tab Bottom Nav** | `.tabbar` currently holds 5 equal-width tabs | Adding a 6th tab (`Attendance`) fits cleanly on 360px+ screens if labels stay compact (`Attd` or icon + short label) and font/padding scale via existing `@media (max-width: 360px)`. |
| **120 FPS Perf Budget** | Strict compositor-only animations (`transform`/`opacity`), 14px blur cap, `contain: layout paint` | All new Attendance cards, lists, and charts must follow the exact same tokens and rules. |
| **Background Location** | Android 10–14 restrict background GPS and Doze throttles timers | Cannot guarantee 100% uptime on every OEM (Xiaomi, Oppo, Vivo, etc.). Must provide permission education, battery-optimization guidance, and `UNVERIFIED` fallback. |
| **GPS Spoofing** | Location alone cannot prove classroom presence | Explicitly label as *GPS-based campus presence verification (not official college attendance)*. Detect mock locations where Android exposes `isFromMockProvider()` / `isMock()`. |
| **CI Environment** | Sandbox has no browser and no local Gradle SDK; APK builds run in GitHub Actions | All JS logic must be unit-tested via `node --test` and jsdom smoke tests; native code must compile cleanly in GitHub Actions. |
