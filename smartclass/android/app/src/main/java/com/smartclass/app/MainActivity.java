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
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Smart Class — native shell for the Liquid Glass timetable PWA.
 *
 * The page runs from bundled assets (file:///android_asset/web/…), keeps its
 * state in WebView localStorage, and posts real Android notifications through
 * the window.SmartClassAndroid JS bridge.
 */
public class MainActivity extends Activity {

    private static final String CHANNEL_ID = "smartclass_reminders";
    private static final int PERMISSION_REQUEST = 1001;

    private WebView web;
    private NotificationManager notifications;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        notifications = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        createChannel();

        web = new WebView(this);
        setContentView(web);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);      // localStorage: timetable + settings
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        web.setWebViewClient(new WebViewClient());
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
     * Exposed to the page as window.SmartClassAndroid — the reminder engine
     * prefers this bridge so alerts become real Android notifications.
     */
    public class Bridge {

        @JavascriptInterface
        public boolean isAvailable() {
            return true;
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
