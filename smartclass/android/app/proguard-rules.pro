# No release shrinking configured; keep the JS bridge if minification is enabled later.
-keepclassmembers class com.smartclass.app.MainActivity$Bridge {
    public *;
}
