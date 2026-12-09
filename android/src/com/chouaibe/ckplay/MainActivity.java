package com.chouaibe.ckplay;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * CK Play — Native Android Personal App Store Host
 *
 * Wraps https://chouaibe-k.github.io/ck-play/ in a native Material container with:
 * - Direct in-app HTTPS APK downloader (follows GitHub Release redirects) with live progress overlay
 * - One-tap native Android PackageInstaller launch via ApkFileProvider (Android 7-15)
 * - Automatic REQUEST_INSTALL_PACKAGES permission prompt + seamless resume
 * - Real PackageManager inspection (detects installed apps, version checks, direct Open launch)
 * - Native Android Share Sheet & dynamic Light/Dark system bar syncing
 */
public class MainActivity extends Activity {

    private static final String STORE_URL = "https://chouaibe-k.github.io/ck-play/";
    private static final String APP_VERSION = "1.0.0";
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_UNKNOWN_SOURCES = 1002;

    private FrameLayout rootLayout;
    private WebView webView;
    private ProgressBar pageProgress;
    private LinearLayout downloadCard;
    private TextView downloadTitle;
    private TextView downloadDetail;
    private ProgressBar downloadBar;
    private LinearLayout offlineOverlay;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService downloadExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);
    private volatile boolean isDownloading = false;

    private String pendingInstallFileName = null;
    private ValueCallback<Uri[]> filePathCallback = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        buildUi();
        configureWebView();
        applySystemBarTheme(false);

        String startUrl = resolveIntentUrl(getIntent());
        webView.loadUrl(startUrl);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String target = resolveIntentUrl(intent);
        if (webView != null && target != null) {
            webView.loadUrl(target);
        }
    }

    private String resolveIntentUrl(Intent intent) {
        if (intent != null && Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) {
            String u = intent.getData().toString();
            if (u.startsWith("https://chouaibe-k.github.io/ck-play")) {
                return u;
            }
        }
        return STORE_URL;
    }

    private int dp(int value) {
        return (int) TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        );
    }

    private void buildUi() {
        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.WHITE);

        // Android 15 (API 35) edge-to-edge safe inset padding
        rootLayout.setOnApplyWindowInsetsListener((v, insets) -> {
            int top = insets.getSystemWindowInsetTop();
            int bottom = insets.getSystemWindowInsetBottom();
            int left = insets.getSystemWindowInsetLeft();
            int right = insets.getSystemWindowInsetRight();
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets sys = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                );
                top = sys.top;
                bottom = sys.bottom;
                left = sys.left;
                right = sys.right;
            }
            v.setPadding(left, top, right, bottom);
            return insets;
        });

        // 1. WebView
        webView = new WebView(this);
        rootLayout.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // 2. Slim top emerald loading indicator
        pageProgress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        pageProgress.setMax(100);
        pageProgress.setVisibility(View.GONE);
        if (pageProgress.getProgressDrawable() != null) {
            pageProgress.getProgressDrawable().setTint(Color.parseColor("#01875F"));
        }
        FrameLayout.LayoutParams progLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(3)
        );
        progLp.gravity = Gravity.TOP;
        rootLayout.addView(pageProgress, progLp);

        // 3. Floating Native APK Download Progress Card
        downloadCard = new LinearLayout(this);
        downloadCard.setOrientation(LinearLayout.VERTICAL);
        downloadCard.setPadding(dp(18), dp(14), dp(18), dp(14));
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.parseColor("#181C20"));
        cardBg.setCornerRadius(dp(16));
        downloadCard.setBackground(cardBg);
        downloadCard.setElevation(dp(10));
        downloadCard.setVisibility(View.GONE);

        LinearLayout headerRow = new LinearLayout(this);
        headerRow.setOrientation(LinearLayout.HORIZONTAL);
        headerRow.setGravity(Gravity.CENTER_VERTICAL);

        downloadTitle = new TextView(this);
        downloadTitle.setTextColor(Color.WHITE);
        downloadTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        downloadTitle.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        headerRow.addView(downloadTitle, titleLp);

        TextView cancelBtn = new TextView(this);
        cancelBtn.setText("Cancel");
        cancelBtn.setTextColor(Color.parseColor("#6EE7B7"));
        cancelBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        cancelBtn.setTypeface(Typeface.DEFAULT_BOLD);
        cancelBtn.setPadding(dp(10), dp(4), dp(4), dp(4));
        cancelBtn.setOnClickListener(v -> {
            cancelRequested.set(true);
            downloadDetail.setText("Cancelling...");
        });
        headerRow.addView(cancelBtn);
        downloadCard.addView(headerRow);

        downloadDetail = new TextView(this);
        downloadDetail.setTextColor(Color.parseColor("#CBD5E1"));
        downloadDetail.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        downloadDetail.setPadding(0, dp(3), 0, dp(8));
        downloadCard.addView(downloadDetail);

        downloadBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        downloadBar.setMax(100);
        if (downloadBar.getProgressDrawable() != null) {
            downloadBar.getProgressDrawable().setTint(Color.parseColor("#10B981"));
        }
        downloadCard.addView(downloadBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(6)
        ));

        FrameLayout.LayoutParams cardLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        cardLp.gravity = Gravity.BOTTOM;
        cardLp.setMargins(dp(14), 0, dp(14), dp(74));
        rootLayout.addView(downloadCard, cardLp);

        // 4. Offline Fallback Overlay
        offlineOverlay = new LinearLayout(this);
        offlineOverlay.setOrientation(LinearLayout.VERTICAL);
        offlineOverlay.setGravity(Gravity.CENTER);
        offlineOverlay.setBackgroundColor(Color.WHITE);
        offlineOverlay.setPadding(dp(28), dp(28), dp(28), dp(28));
        offlineOverlay.setVisibility(View.GONE);

        TextView offTitle = new TextView(this);
        offTitle.setText("CK Play is Offline");
        offTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        offTitle.setTypeface(Typeface.DEFAULT_BOLD);
        offTitle.setTextColor(Color.parseColor("#202124"));
        offlineOverlay.addView(offTitle);

        TextView offDesc = new TextView(this);
        offDesc.setText("Connect to Wi-Fi or mobile data to browse and install your latest Android apps.");
        offDesc.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        offDesc.setTextColor(Color.parseColor("#5F6368"));
        offDesc.setGravity(Gravity.CENTER);
        offDesc.setPadding(0, dp(8), 0, dp(20));
        offlineOverlay.addView(offDesc);

        Button retryBtn = new Button(this);
        retryBtn.setText("Retry Connection");
        retryBtn.setTextColor(Color.WHITE);
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(Color.parseColor("#01875F"));
        btnBg.setCornerRadius(dp(10));
        retryBtn.setBackground(btnBg);
        retryBtn.setPadding(dp(24), dp(12), dp(24), dp(12));
        retryBtn.setOnClickListener(v -> {
            offlineOverlay.setVisibility(View.GONE);
            webView.reload();
        });
        offlineOverlay.addView(retryBtn);

        rootLayout.addView(offlineOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        setContentView(rootLayout);
    }

    private void configureWebView() {
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " CKPlayAndroid/" + APP_VERSION);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new NativeBridge(), "CKPlayNative");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress >= 100) {
                    pageProgress.setVisibility(View.GONE);
                } else {
                    pageProgress.setVisibility(View.VISIBLE);
                    pageProgress.setProgress(newProgress);
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    startActivityForResult(intent, REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "Cannot open file picker", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String url = uri.toString();

                // Intercept direct APK downloads cleanly
                if (url.toLowerCase(Locale.US).contains(".apk")) {
                    String guessName = URLUtil.guessFileName(url, null, ApkFileProvider.MIME_APK);
                    startNativeApkDownload(url, guessName, guessName.replace(".apk", ""));
                    return true;
                }

                // Keep CK Play storefront navigation inside WebView
                if (url.startsWith("https://chouaibe-k.github.io/ck-play")) {
                    return false;
                }

                // Open WhatsApp, GitHub source repos, or external links in their native apps
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "No app found to open link", Toast.LENGTH_SHORT).show();
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                offlineOverlay.setVisibility(View.GONE);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    offlineOverlay.setVisibility(View.VISIBLE);
                }
            }
        });

        // Fallback download listener in case a user taps any direct download link
        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            String guess = URLUtil.guessFileName(url, contentDisposition, mimetype);
            if (url.toLowerCase(Locale.US).contains(".apk")
                    || ApkFileProvider.MIME_APK.equalsIgnoreCase(mimetype)
                    || guess.toLowerCase(Locale.US).endsWith(".apk")) {
                startNativeApkDownload(url, guess, guess.replace(".apk", ""));
            } else {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Could not open download link", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    private void applySystemBarTheme(boolean dark) {
        Window window = getWindow();
        int bg = dark ? Color.parseColor("#111315") : Color.WHITE;
        window.setStatusBarColor(bg);
        window.setNavigationBarColor(bg);
        rootLayout.setBackgroundColor(bg);

        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController ctrl = window.getInsetsController();
            if (ctrl != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                ctrl.setSystemBarsAppearance(dark ? 0 : mask, mask);
            }
        } else if (Build.VERSION.SDK_INT >= 23) {
            int flags = window.getDecorView().getSystemUiVisibility();
            if (dark) {
                flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            } else {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            }
            window.getDecorView().setSystemUiVisibility(flags);
        }
    }

    /* ---------- Native APK Downloader & Package Installer ---------- */
    private void startNativeApkDownload(String urlStr, String rawFileName, String appName) {
        if (isDownloading) {
            mainHandler.post(() -> Toast.makeText(
                    this, "A download is already in progress. Please wait or cancel it.", Toast.LENGTH_SHORT
            ).show());
            return;
        }

        final String safeName = ApkFileProvider.sanitizeFileName(rawFileName);
        final String displayName = (appName != null && !appName.trim().isEmpty()) ? appName.trim() : safeName;
        isDownloading = true;
        cancelRequested.set(false);

        mainHandler.post(() -> {
            downloadTitle.setText("Downloading " + displayName + "...");
            downloadDetail.setText("Connecting securely...");
            downloadBar.setIndeterminate(true);
            downloadCard.setVisibility(View.VISIBLE);
        });

        downloadExecutor.execute(() -> {
            File outFile = new File(ApkFileProvider.getApkCacheDir(this), safeName);
            File tmpFile = new File(ApkFileProvider.getApkCacheDir(this), safeName + ".part");
            HttpURLConnection conn = null;

            try {
                // Follow up to 6 HTTPS redirects (e.g. GitHub Releases -> objects.githubusercontent.com)
                String currentUrl = urlStr;
                for (int hop = 0; hop < 6; hop++) {
                    URL u = new URL(currentUrl);
                    conn = (HttpURLConnection) u.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", "CKPlayAndroid/" + APP_VERSION);
                    int code = conn.getResponseCode();
                    if (code == HttpURLConnection.HTTP_MOVED_PERM
                            || code == HttpURLConnection.HTTP_MOVED_TEMP
                            || code == HttpURLConnection.HTTP_SEE_OTHER
                            || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null) throw new Exception("Empty redirect location");
                        currentUrl = new URL(u, loc).toString();
                    } else if (code >= 200 && code < 300) {
                        break;
                    } else {
                        throw new Exception("Server returned HTTP " + code);
                    }
                }

                if (conn == null) throw new Exception("Connection failed");
                long totalBytes = conn.getContentLengthLong();
                long downloaded = 0;
                int lastPct = -1;

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(tmpFile)) {
                    byte[] buf = new byte[16384];
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        if (cancelRequested.get()) {
                            throw new InterruptedException("Download cancelled");
                        }
                        out.write(buf, 0, read);
                        downloaded += read;

                        if (totalBytes > 0) {
                            int pct = (int) Math.min(100, (downloaded * 100L) / totalBytes);
                            if (pct != lastPct) {
                                lastPct = pct;
                                final int fPct = pct;
                                final String detail = String.format(
                                        Locale.US, "%d%%  ·  %.1f / %.1f MB",
                                        fPct, downloaded / 1048576.0, totalBytes / 1048576.0
                                );
                                mainHandler.post(() -> {
                                    downloadBar.setIndeterminate(false);
                                    downloadBar.setProgress(fPct);
                                    downloadDetail.setText(detail);
                                });
                            }
                        } else {
                            final String detail = String.format(Locale.US, "%.1f MB downloaded...", downloaded / 1048576.0);
                            mainHandler.post(() -> downloadDetail.setText(detail));
                        }
                    }
                }

                if (outFile.exists()) outFile.delete();
                if (!tmpFile.renameTo(outFile)) {
                    throw new Exception("Could not save downloaded APK");
                }

                mainHandler.post(() -> {
                    downloadCard.setVisibility(View.GONE);
                    isDownloading = false;
                    launchApkInstaller(safeName, displayName);
                });

            } catch (InterruptedException cancelled) {
                tmpFile.delete();
                mainHandler.post(() -> {
                    downloadCard.setVisibility(View.GONE);
                    isDownloading = false;
                    Toast.makeText(this, "Download cancelled", Toast.LENGTH_SHORT).show();
                });
            } catch (Exception e) {
                tmpFile.delete();
                final String msg = e.getMessage() != null ? e.getMessage() : "Download failed";
                mainHandler.post(() -> {
                    downloadCard.setVisibility(View.GONE);
                    isDownloading = false;
                    Toast.makeText(this, "Download error: " + msg, Toast.LENGTH_LONG).show();
                });
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private void launchApkInstaller(String safeFileName, String displayName) {
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            pendingInstallFileName = safeFileName;
            new AlertDialog.Builder(this)
                    .setTitle("Allow CK Play to Install Apps")
                    .setMessage("To install " + displayName + " with 1 tap, enable \"Allow from this source\" for CK Play once in Android Settings.")
                    .setPositiveButton("Open Settings", (d, w) -> {
                        Intent intent = new Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getPackageName())
                        );
                        startActivityForResult(intent, REQ_UNKNOWN_SOURCES);
                    })
                    .setNegativeButton("Cancel", (d, w) -> pendingInstallFileName = null)
                    .show();
            return;
        }

        try {
            Uri apkUri = ApkFileProvider.getUriForApk(safeFileName);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(apkUri, ApkFileProvider.MIME_APK);
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(install);
        } catch (Exception e) {
            Toast.makeText(this, "Could not launch installer: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        // If user just granted install permission and returned, launch the pending APK installer automatically!
        if (pendingInstallFileName != null && Build.VERSION.SDK_INT >= 26
                && getPackageManager().canRequestPackageInstalls()) {
            String resumeFile = pendingInstallFileName;
            pendingInstallFileName = null;
            launchApkInstaller(resumeFile, resumeFile);
        }
        // Refresh storefront installed-app badges when returning from installing an app
        if (webView != null) {
            webView.evaluateJavascript("window.onCKPlayNativeResume && window.onCKPlayNativeResume();", null);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback != null) {
                Uri[] result = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                filePathCallback.onReceiveValue(result);
                filePathCallback = null;
            }
        } else if (requestCode == REQ_UNKNOWN_SOURCES) {
            if (pendingInstallFileName != null && Build.VERSION.SDK_INT >= 26
                    && getPackageManager().canRequestPackageInstalls()) {
                String resumeFile = pendingInstallFileName;
                pendingInstallFileName = null;
                launchApkInstaller(resumeFile, resumeFile);
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        downloadExecutor.shutdownNow();
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    /* ---------- JavaScript Bridge Exposed to CK Play Web Storefront ---------- */
    public class NativeBridge {

        @JavascriptInterface
        public boolean isNativeApp() {
            return true;
        }

        @JavascriptInterface
        public String getAppVersion() {
            return APP_VERSION;
        }

        @JavascriptInterface
        public void downloadAndInstall(String url, String fileName, String appName) {
            startNativeApkDownload(url, fileName, appName);
        }

        @JavascriptInterface
        public String getInstalledInfo(String packageId) {
            JSONObject obj = new JSONObject();
            try {
                if (packageId == null || packageId.trim().isEmpty()) {
                    obj.put("installed", false);
                    return obj.toString();
                }
                PackageInfo info = getPackageManager().getPackageInfo(packageId.trim(), 0);
                obj.put("installed", true);
                obj.put("versionName", info.versionName != null ? info.versionName : "1.0.0");
                long vCode = Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
                obj.put("versionCode", vCode);
            } catch (PackageManager.NameNotFoundException e) {
                try {
                    obj.put("installed", false);
                } catch (Exception ignored) {}
            } catch (Exception e) {
                try {
                    obj.put("installed", false);
                } catch (Exception ignored) {}
            }
            return obj.toString();
        }

        @JavascriptInterface
        public boolean launchApp(String packageId) {
            try {
                Intent launch = getPackageManager().getLaunchIntentForPackage(packageId);
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(launch);
                    return true;
                }
            } catch (Exception ignored) {}
            return false;
        }

        @JavascriptInterface
        public void shareText(String title, String text) {
            mainHandler.post(() -> {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_SUBJECT, title);
                send.putExtra(Intent.EXTRA_TEXT, text);
                startActivity(Intent.createChooser(send, title));
            });
        }

        @JavascriptInterface
        public void setTheme(String theme) {
            final boolean dark = "dark".equalsIgnoreCase(theme);
            mainHandler.post(() -> applySystemBarTheme(dark));
        }
    }
}
