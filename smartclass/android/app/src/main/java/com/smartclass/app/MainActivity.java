package com.smartclass.app;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Smart Class — native shell for the Liquid Glass timetable PWA.
 *
 * The page runs from bundled assets (file:///android_asset/web/…), keeps its
 * state in WebView localStorage, posts real Android notifications, and reads
 * GPS fixes via window.SmartClassAndroid.
 */
public class MainActivity extends Activity {

    private static final String CHANNEL_ID = "smartclass_reminders";
    private static final int PERMISSION_REQUEST = 1001;
    private static final int LOCATION_PERMISSION_REQUEST = 1002;

    private WebView web;
    private NotificationManager notifications;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private String pendingGeoOrigin;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        notifications = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        createChannel();

        web = new WebView(this);
        setContentView(web);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);      // localStorage: timetable + settings + attendance
        settings.setDatabaseEnabled(true);
        settings.setGeolocationEnabled(true);     // allow WebView geolocation API
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(
                    String origin, GeolocationPermissions.Callback callback) {
                if (hasLocationPermission()) {
                    callback.invoke(origin, true, false);
                } else {
                    pendingGeoOrigin = origin;
                    pendingGeoCallback = callback;
                    requestLocationPermissions();
                }
            }
        });
        web.addJavascriptInterface(new Bridge(), "SmartClassAndroid");

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, PERMISSION_REQUEST);
        }

        web.loadUrl("file:///android_asset/web/index.html");
    }

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    private void requestLocationPermissions() {
        requestPermissions(new String[]{
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
        }, LOCATION_PERMISSION_REQUEST);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == LOCATION_PERMISSION_REQUEST) {
            boolean granted = hasLocationPermission();
            if (pendingGeoCallback != null && pendingGeoOrigin != null) {
                pendingGeoCallback.invoke(pendingGeoOrigin, granted, false);
                pendingGeoCallback = null;
                pendingGeoOrigin = null;
            }
            if (web != null) {
                final String js = "window.__smartClassLocationPermissionResult && window.__smartClassLocationPermissionResult(" + granted + ");";
                web.post(() -> web.evaluateJavascript(js, null));
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    private void createChannel() {
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Class reminders",
                NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("Timetable, laboratory and custom reminders");
        notifications.createNotificationChannel(channel);
    }

    /**
     * Exposed to the page as window.SmartClassAndroid.
     */
    public class Bridge {

        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public boolean hasLocationPermission() {
            return MainActivity.this.hasLocationPermission();
        }

        @JavascriptInterface
        public void requestLocationPermission() {
            runOnUiThread(() -> MainActivity.this.requestLocationPermissions());
        }

        @JavascriptInterface
        public void openAppSettings() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.fromParts("package", getPackageName(), null));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            });
        }

        /**
         * Returns JSON string with the best available device location fix:
         * { ok, lat, lng, accuracyM, isMock, timestampMs, provider, error }
         */
        @JavascriptInterface
        public String getCurrentLocation() {
            JSONObject out = new JSONObject();
            try {
                if (!MainActivity.this.hasLocationPermission()) {
                    out.put("ok", false);
                    out.put("error", "PERMISSION_DENIED");
                    return out.toString();
                }

                LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
                if (lm == null) {
                    out.put("ok", false);
                    out.put("error", "UNAVAILABLE");
                    return out.toString();
                }

                boolean gpsOn = false;
                boolean netOn = false;
                try { gpsOn = lm.isProviderEnabled(LocationManager.GPS_PROVIDER); } catch (Exception ignored) {}
                try { netOn = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER); } catch (Exception ignored) {}
                if (!gpsOn && !netOn) {
                    out.put("ok", false);
                    out.put("error", "GPS_DISABLED");
                    return out.toString();
                }

                Location best = null;
                if (gpsOn) {
                    try { best = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER); } catch (SecurityException ignored) {}
                }
                if (netOn) {
                    try {
                        Location netLoc = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                        if (best == null || (netLoc != null && netLoc.getTime() > best.getTime())) {
                            best = netLoc;
                        }
                    } catch (SecurityException ignored) {}
                }

                if (best == null) {
                    out.put("ok", false);
                    out.put("error", "TIMEOUT");
                    return out.toString();
                }

                boolean isMock = false;
                if (Build.VERSION.SDK_INT >= 31) {
                    isMock = best.isMock();
                } else {
                    isMock = best.isFromMockProvider();
                }

                out.put("ok", true);
                out.put("lat", best.getLatitude());
                out.put("lng", best.getLongitude());
                out.put("accuracyM", best.getAccuracy());
                out.put("isMock", isMock);
                out.put("timestampMs", best.getTime());
                out.put("provider", best.getProvider() == null ? "unknown" : best.getProvider());
            } catch (JSONException | RuntimeException e) {
                try {
                    out.put("ok", false);
                    out.put("error", "UNAVAILABLE");
                } catch (JSONException ignored) {}
            }
            return out.toString();
        }

        /** @return true when the notification was posted to the status bar. */
        @JavascriptInterface
        public boolean notify(String title, String body) {
            try {
                if (Build.VERSION.SDK_INT >= 33
                        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                                != PackageManager.PERMISSION_GRANTED) {
                    return false;
                }

                Intent open = new Intent(MainActivity.this, MainActivity.class);
                open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                PendingIntent content = PendingIntent.getActivity(
                        MainActivity.this,
                        0,
                        open,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

                String safeTitle = title == null ? "Smart Class" : title;
                String safeBody = body == null ? "" : body;

                Notification.Builder builder = new Notification.Builder(MainActivity.this, CHANNEL_ID)
                        .setContentTitle(safeTitle)
                        .setContentText(safeBody)
                        .setStyle(new Notification.BigTextStyle().bigText(safeBody))
                        .setSmallIcon(R.drawable.ic_stat)
                        .setContentIntent(content)
                        .setAutoCancel(true);

                notifications.notify((int) (System.currentTimeMillis() & 0x7fffffff), builder.build());
                return true;
            } catch (RuntimeException e) {
                return false;
            }
        }
    }
}
