# Smart Class — Liquid Glass Timetable & Reminders

A premium, Android-first **Smart College Timetable and Reminder** application with an
Apple-inspired **Liquid Glass** interface: real backdrop-refracting glass panes, animated
conic border rings, spring transitions, liquid button ripples, floating glass particles
and adaptive light/dark mode.

The first screen instantly answers: *आज कौन-सी क्लास है? · अभी कौन-सा Period चल रहा है?
· अगली क्लास कौन-सी है? · कितने बजे हैं? · आज Lab है या नहीं? · Lab में कौन-सा Batch? ·
कितनी Classes बाकी हैं?*

Zero runtime dependencies. Everything — timetable, settings, reminder history — is stored
offline in the browser; there are no accounts, no backend and no network calls.

## Quick start

```sh
cd smartclass
npm start          # serves http://localhost:3200  (Node 18+, zero dependencies)
```

Open it on a phone (or use the sandbox preview), then **Install app** from the browser
menu — the service worker caches the whole shell so it keeps working offline.

## Build & download

```sh
npm i --no-save esbuild jsdom   # dev-only tools (build + smoke tests)
npm run build                   # → dist/ production build
```

`npm run build` bundles `src/` with esbuild, rewrites the shell to relative paths,
generates a bundle-aware service worker, inlines everything into
`dist/smart-class-standalone.html` (one file you can double-click) and packs
`dist/smart-class.zip`. The server then exposes:

| Route | Result |
| --- | --- |
| `/download` | `smart-class.zip` as a file attachment |
| `/download/single` | `smart-class-standalone.html` as a file attachment |
| `/dist/` | the production build served live |
| `/download/status` | `{ built, zip, sizes }` JSON |

```sh
npm test           # 33 unit tests for the schedule engine (node --test)
npm run check      # syntax check of every module
npm run icons      # regenerate the PWA PNG icons (pure-node PNG encoder)
npm run smoke      # 36-check DOM smoke test of the source app   (needs jsdom)
npm run smoke:dist # 9-check boot + bridge test of the built bundle (needs jsdom)
```

## Android APK via GitHub Actions

`android/` is a minimal **WebView shell** that ships `dist/` as assets and
exposes `window.SmartClassAndroid` — a JS bridge the reminder engine prefers, so
deliveries become **real Android status-bar notifications** (POST_NOTIFICATIONS
is requested on first launch; tapping one opens the app). State still lives in
WebView `localStorage`, so the APK works fully offline.

**Latest build:** <https://github.com/farhanakhtar001458-ai/Apna-kharcha/releases/tag/smartclass-v1.0.0>
— `smart-class-v1.0.0.apk`, `smart-class.zip` and `smart-class-standalone.html`
are attached to every green run of the workflow.

CI lives at `.github/workflows/smart-class.yml` and runs on every push:

1. **web** — unit tests + production build, uploads the `smart-class-web` artifact
2. **apk** — installs Gradle 8.9 + Android SDK (platform 34), runs
   `gradle -p smartclass/android assembleDebug`, uploads the `smart-class-apk`
   artifact (`app-debug.apk`)

Local equivalent (needs JDK 17 + Android SDK):

```sh
npm run build                     # produce dist/ first (assets are synced from it)
gradle -p android assembleDebug   # run from smartclass/
# → android/app/build/outputs/apk/debug/app-debug.apk
```

## What's inside

| Screen | Contents |
| --- | --- |
| **Home** | Greeting + live digital clock, animated live-status card (`CURRENT CLASS` / `NEXT CLASS` / `UPCOMING LAB` / `BREAK TIME` / `LUNCH BREAK` / `COLLEGE FINISHED` / `HOLIDAY` / `WEEKEND`, each with its own glass animation), next-class countdown with animated digits, total/done/left/practicals stats, **TODAY'S PRACTICAL** card with batch chips, and the full day's class list with Done/Left filters and a NOW rail. |
| **Week** | Mon–Fri day tabs (today auto-highlighted), period timeline with `THEORY · LAB · CONTINUED LAB · LUNCH · LIBRARY · COUNSELLING · BREAK` glass badges, current-period highlight, plus **Subjects** (subject-wise weekly roll-up) and **Faculty** (initials → classes taught) views. |
| **Labs** | Intelligent lab detection: today's practical hero (live / upcoming / done), next practical countdown across the week, per-day lab cards with **B1/B2 batch splits**, faculty and duration. Theory classes are never classified as labs. |
| **Alerts** | Notification permission flow, master + per-category switches, 30 / 15 / 5 min / at-start timing chips, next scheduled reminder, custom reminder creator, and the **Notification Center** history (what fired, when, delivered or in-app only). |
| **Settings** | Light / dark / auto theme, **Holiday mode** (date + label, pauses reminders), full **timetable editor** (times, subjects, faculty, types, lab batches, per-day reset), reset-to-default, storage status and reset-all. |

## The original college timetable

`data/timetable.js` holds the canonical Monday–Friday sheet exactly as provided
(columns = Mon…Fri), kept **completely separate from the UI**:

- 09:00–10:00, 10:10–11:00, 11:00–11:50, 11:50–12:40, 12:40–01:20 **LUNCH**,
  01:20–02:10, 02:10–03:00, 03:00–03:45, 03:45–04:30 each day
- Practical blocks (`PHY/BME · BCEM/BCE · BME/PHY · BCE/BCEM`) are modelled as
  `lab` + `labContd` slot pairs with per-batch groups (`B1 – Physics`, `B2 – BME`…)
- `(Contd.)` markers on lecture slots are preserved as a continuation flag

Classification rules: a slot counts as a class unless it is lunch / library /
counselling / break; only `lab` + `labContd` slots are practicals.

## Smart reminder engine

`src/reminders.js` schedules **real** notifications:

- **Class reminders** at 30 min, 15 min, 5 min and at start time —
  *"Your Physics class starts in 15 minutes."*, *"Your next class is BME. Get ready!"*
- **Lab reminders** — evening before (*"Reminder: Tomorrow you have a practical
  laboratory."*) and morning-of count (*"Today you have 2 laboratory sessions."*)
- **Custom reminders** you create (title + date + time + note)
- Delivery order: Service Worker `showNotification()` → `Notification` constructor →
  in-app glass toast, so you always see the alert even if the OS blocks it
- Every delivery is **de-duplicated** through persisted keys and logged to the
  Notification Center; holidays suppress the day's reminders
- Missed *“class starts now”* pings are caught up the next time the app opens while
  the class is still running

**Honest limitation:** browsers can only fire scheduled notifications while a tab (or
the installed PWA) is alive — there is no push server. Keep Smart Class open in a tab
(or installed) for on-time delivery; the catch-up path covers missed start alerts.

## Project structure

```
smartclass/
├── index.html              # app shell + inline SVG icon sprite
├── styles.css              # Liquid Glass design system (tokens, panes, animations)
├── manifest.webmanifest    # PWA manifest (standalone, portrait)
├── sw.js                   # offline shell cache + notification click handling
├── favicon.svg
├── icons/                  # 192 / 512 / maskable PNG icons (npm run icons)
├── data/timetable.js       # canonical timetable data — no UI code
├── src/
│   ├── engine.js           # pure schedule maths: weekday/time, live day state,
│   │                       #   lab detection, subject/faculty roll-ups, messages
│   ├── store.js            # localStorage persistence (timetable, settings, history)
│   ├── reminders.js        # reminder scheduler + notification delivery
│   └── app.js              # screens, sheets, editor, navigation, tick loop
├── test/engine.test.js     # 33 unit tests (node --test)
├── scripts/
│   ├── make-icons.mjs      # dependency-free PNG icon renderer
│   ├── build.mjs           # production build → dist/ (esbuild)
│   ├── smoke.mjs           # jsdom smoke test of the source app (dev only)
│   └── smoke-dist.mjs      # jsdom boot test of the built bundle (dev only)
├── dist/                   # generated build (git-ignored): index.html, app.js,
│                           #   standalone HTML, smart-class.zip
└── server.mjs              # zero-dependency static server (0.0.0.0:3200)
```

## Accuracy guarantees (unit-tested)

- weekday detection never shows yesterday's timetable as today's — every snapshot is
  computed from the live clock against `Mon–Fri` only (weekends report `WEEKEND`)
- time parsing (`09:00`, `1:20 PM`), durations, countdowns and AM/PM formatting
- completed / remaining / current / next classification at every boundary of the day
- lab merging (`lab` + `labContd` → one practical with batches) and the
  "theory is never a lab" rule
- reminder keys are unique (no duplicate notifications) and fire at exact instants
- storage sanitisation: corrupted saves fall back to the college default safely
