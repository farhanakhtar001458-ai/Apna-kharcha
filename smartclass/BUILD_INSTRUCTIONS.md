# Smart Class — Build Instructions

## Web Bundle (PWA)
```bash
cd smartclass
npm i --no-save --no-package-lock jsdom esbuild
npm run check
npm test
npm run smoke
npm run build
npm run smoke:dist
```

Outputs are generated in `smartclass/dist/`:
- `index.html`
- `app.js` (bundled & minified)
- `smart-class-standalone.html`
- `smart-class.zip`

## Android APK
The Android WebView shell lives in `smartclass/android/` (`minSdk 26`, `targetSdk 34`, JDK 17).
In CI, `.github/workflows/smart-class.yml` builds the web bundle, copies `smartclass/dist/` into `smartclass/android/app/src/main/assets/web/`, assembles the debug APK with Gradle 8.9, and publishes assets to the `smartclass-v1.0.0` GitHub Release.
