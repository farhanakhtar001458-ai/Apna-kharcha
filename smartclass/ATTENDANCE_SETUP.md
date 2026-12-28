# Smart Class — Attendance Setup Guide

## 1. Configuring the SIRT Bhopal Campus Boundary
Smart Class does **not** ship fabricated GPS coordinates for Sagar Institute of Research and Technology (SIRT), Bhopal (~11 lakh sq. ft.).

To configure the real campus polygon:
1. Open the app and tap **Attd → Map**.
2. Paste either:
   - A **GeoJSON Polygon** (`{"type":"Polygon","coordinates":[[[lng,lat],...]]}`), **or**
   - A JSON array of vertices (`[{"lat": ..., "lng": ...}, ...]`, minimum 3 points).
3. Tap **Save Boundary**.
4. Tap **Check My Location** while physically inside the campus to verify `INSIDE_CAMPUS` and GPS accuracy.

## 2. Policy Settings
In **Attd → Map → Attendance Policy**, you can tune:
- **Min dwell time (minutes)** (default `15`)
- **Grace period (minutes)** (default `10`)
- **Max GPS accuracy (meters)** (default `50`)

## 3. Required Android Permissions
Declared in `smartclass/android/app/src/main/AndroidManifest.xml`:
- `INTERNET`
- `ACCESS_COARSE_LOCATION` / `ACCESS_FINE_LOCATION`
- `ACCESS_BACKGROUND_LOCATION`
- `FOREGROUND_SERVICE` / `FOREGROUND_SERVICE_LOCATION`
- `RECEIVE_BOOT_COMPLETED`

## 4. Limitations & Disclaimer
- Location alone does not prove classroom attendance; this module is **GPS-based campus presence verification**, not official college attendance.
- GPS checks are **not** tamper-proof. Mock-location flags and poor accuracy always resolve to `UNVERIFIED` (never `ABSENT`).
- Background location execution varies across Android OEMs due to Doze mode and battery-optimization policies.
