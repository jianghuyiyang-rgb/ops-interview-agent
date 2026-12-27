package com.ops.interview;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * 运维面试 Agent · 手机壳
 * 一个 WebView 装住本地/公网服务：地址可改，支持麦克风（实时通话）、文件选择、Word 下载。
 */
public class MainActivity extends Activity {

    private static final String PREFS = "ops";
    private static final String KEY_SERVER = "server";
    private static final String DEFAULT_SERVER = "http://192.168.3.6:7788";
    private static final String BG = "#f7f8fd";

    private WebView web;
    private FrameLayout root;
    private ValueCallback<Uri[]> fileCallback;
    private static final int REQ_FILE = 1001;
    private static final int REQ_MIC = 1002;
    private boolean pageFailed = false;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        requestWindowFeature(Window.FEATURE_NO_TITLE);

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor(BG));

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor(BG));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setBuiltInZoomControls(false);
        s.setAllowFileAccess(true);
        String ua = s.getUserAgentString();
        s.setUserAgentString(ua + " OpsInterviewApp/1.1");

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new Bridge(), "OpsApp");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                String scheme = u.getScheme() == null ? "" : u.getScheme();
                if (scheme.equals("http") || scheme.equals("https")) {
                    // 站内链接留在 App；招聘平台等站外链接交给系统浏览器（要登录、要投递，WebView 里不好用）
                    String cur = view.getUrl();
                    String curHost = cur == null ? null : Uri.parse(cur).getHost();
                    String host = u.getHost();
                    if (curHost != null && host != null && !host.equalsIgnoreCase(curHost)) {
                        try {
                            startActivity(new Intent(Intent.ACTION_VIEW, u));
                            return true;
                        } catch (Throwable ignored) { }
                    }
                    return false;
                }
                if (scheme.equals("file")) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Throwable ignored) { }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!pageFailed) hideError();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req != null && req.isForMainFrame()) showError();
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                // 实时通话要麦克风：WebView 里必须显式放行
                runOnUiThread(new Runnable() {
                    @Override public void run() {
                        try { request.grant(request.getResources()); } catch (Throwable t) { request.deny(); }
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try {
                    Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*");
                    startActivityForResult(Intent.createChooser(i, "选择文件"), REQ_FILE);
                    return true;
                } catch (Throwable t) {
                    fileCallback = null;
                    return false;
                }
            }
        });

        web.setDownloadListener(new android.webkit.DownloadListener() {
            @Override
            public void onDownloadStart(String url, String ua, String cd, String mime, long len) {
                try {
                    DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                    String cookie = CookieManager.getInstance().getCookie(url);
                    if (cookie != null) r.addRequestHeader("Cookie", cookie);
                    r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, URLUtil.guessFileName(url, cd, mime));
                    DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                    dm.enqueue(r);
                    Toast.makeText(MainActivity.this, "已开始下载到「下载」目录", Toast.LENGTH_SHORT).show();
                } catch (Throwable t) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Throwable ignored) { }
                }
            }
        });

        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
        }

        String saved = prefs().getString(KEY_SERVER, null);
        if (saved == null) {
            // 第一次进来：先给默认地址（同一个 WiFi 直连），并说明怎么改
            prefs().edit().putString(KEY_SERVER, DEFAULT_SERVER).apply();
            askServer(true);
        } else {
            load(saved);
        }
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private void load(String base) {
        pageFailed = false;
        String url = base.endsWith("/") ? base : base + "/";
        web.loadUrl(url);
    }

    private void askServer(final boolean first) {
        final EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(prefs().getString(KEY_SERVER, DEFAULT_SERVER));
        input.setHint("http://192.168.3.6:7788");
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int p = dp(18);
        box.setPadding(p, p, p, 0);
        TextView tip = new TextView(this);
        tip.setText("同一个 WiFi：填电脑的局域网地址，比如 http://192.168.3.6:7788\n不在同一个网络：填电脑上「公网访问.bat」给出的 https 地址\n\n以后想改：页面加载失败时点「设置服务器地址」，或在设置页点底部按钮。");
        tip.setTextSize(13);
        tip.setLineSpacing(dp(4), 1f);
        box.addView(tip);
        box.addView(input);
        new AlertDialog.Builder(this)
                .setTitle(first ? "填一下服务器地址" : "设置服务器地址")
                .setView(box)
                .setCancelable(!first)
                .setPositiveButton("保存并打开", new android.content.DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(android.content.DialogInterface d, int w) {
                        String v = input.getText().toString().trim();
                        if (v.isEmpty()) v = DEFAULT_SERVER;
                        if (!v.startsWith("http://") && !v.startsWith("https://")) v = "http://" + v;
                        prefs().edit().putString(KEY_SERVER, v).apply();
                        load(v);
                    }
                })
                .setNegativeButton("取消", new android.content.DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(android.content.DialogInterface d, int w) {
                        if (first) load(prefs().getString(KEY_SERVER, DEFAULT_SERVER));
                    }
                })
                .show();
    }

    private void showError() {
        if (pageFailed) return;
        pageFailed = true;
        String cur = prefs().getString(KEY_SERVER, DEFAULT_SERVER);
        String html = "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>"
                + "<style>body{font-family:-apple-system,'PingFang SC',sans-serif;background:#f7f8fd;color:#2c3550;"
                + "padding:48px 22px;line-height:1.7}h2{font-size:20px;margin:0 0 14px}p{color:#68758f;font-size:14px}"
                + "code{background:#fff;border:1px solid #e6ebf5;border-radius:8px;padding:2px 6px;font-size:13px}"
                + "button{margin-top:18px;width:100%;padding:15px;border:0;border-radius:14px;background:#5b93ee;color:#fff;"
                + "font-size:16px;font-weight:600}</style></head><body>"
                + "<h2>没连上服务器</h2>"
                + "<p>当前地址：<code>" + cur.replace("<", "&lt;") + "</code></p>"
                + "<p>· 电脑上「启动.bat」有没有在跑？<br>"
                + "· 手机和电脑是不是同一个 WiFi？<br>"
                + "· 不在同一个网络时，要先在电脑上双击「公网访问.bat」，再把拿到的 https 地址填进来。</p>"
                + "<button onclick=\"OpsApp.changeServer()\">设置服务器地址</button>"
                + "</body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    private void hideError() {
        pageFailed = false;
    }

    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density);
    }

    public class Bridge {
        @JavascriptInterface
        public void changeServer() {
            runOnUiThread(new Runnable() {
                @Override public void run() { askServer(false); }
            });
        }

        @JavascriptInterface
        public void reload() {
            runOnUiThread(new Runnable() {
                @Override public void run() { load(prefs().getString(KEY_SERVER, DEFAULT_SERVER)); }
            });
        }

        @JavascriptInterface
        public String server() {
            return prefs().getString(KEY_SERVER, DEFAULT_SERVER);
        }

        @JavascriptInterface
        public void toast(String msg) {
            final String m = msg;
            runOnUiThread(new Runnable() {
                @Override public void run() { Toast.makeText(MainActivity.this, m, Toast.LENGTH_SHORT).show(); }
            });
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILE) {
            if (fileCallback != null) {
                Uri[] out = null;
                if (res == RESULT_OK && data != null) {
                    if (data.getData() != null) out = new Uri[]{data.getData()};
                    else if (data.getClipData() != null) {
                        int n = data.getClipData().getItemCount();
                        out = new Uri[n];
                        for (int i = 0; i < n; i++) out[i] = data.getClipData().getItemAt(i).getUri();
                    }
                }
                fileCallback.onReceiveValue(out);
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(req, res, data);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && web != null && web.canGoBack() && !pageFailed) {
            web.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.setVisibility(View.GONE);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
