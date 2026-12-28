package com.revivepk.shop;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/** The REVIVE PK shop as an app: it shows the live shop, so new pairs and prices appear without an app update. */
public class MainActivity extends Activity {
    private static final Uri SHOP = Uri.parse(BuildConfig.SHOP_URL);
    /** The shop's code needs at least this version of the browser part of Android. */
    private static final int MIN_WEBVIEW = 93;

    private FrameLayout root;
    private WebView web;
    private View message;
    private View fullscreen;
    private WebChromeClient.CustomViewCallback fullscreenDone;
    private boolean failed;

    /** The internet is back: open the shop without waiting for a tap. */
    private final ConnectivityManager.NetworkCallback online = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onCapabilitiesChanged(Network network, NetworkCapabilities can) {
            if (can.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) runOnUiThread(() -> {
                if (failed && web != null) web.reload();
            });
        }
    };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        // Newer Android draws apps behind the status and navigation bars: keep the shop between them.
        root.setOnApplyWindowInsetsListener((v, in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
        setContentView(root);
        openShop(state);
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(online);
    }

    private void openShop(Bundle state) {
        try {
            web = new WebView(this);
        } catch (RuntimeException e) { // the browser part is missing, switched off or being updated right now
            askForUpdate();
            return;
        }
        WebSettings s = web.getSettings();
        if (webViewVersion(s.getUserAgentString()) < MIN_WEBVIEW) {
            web.destroy();
            web = null;
            askForUpdate();
            return;
        }
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // the bag and the saved pairs
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " RevivePKApp/" + BuildConfig.VERSION_CODE);
        web.setBackgroundColor(Color.BLACK);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "ReviveApp");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        if (state == null || web.restoreState(state) == null) web.loadUrl(SHOP.toString());
    }

    private static int webViewVersion(String userAgent) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("Chrome/(\\d+)").matcher(userAgent);
        return m.find() ? Integer.parseInt(m.group(1)) : 0;
    }

    private static boolean isShop(Uri uri) {
        return "https".equals(uri.getScheme()) && SHOP.getHost().equals(uri.getHost())
                && uri.getPath() != null && uri.getPath().startsWith(SHOP.getPath());
    }

    /** WhatsApp, the channel and every other address open in their own app. */
    private void openOutside(Uri uri) {
        String scheme = uri.getScheme();
        if (!"https".equals(scheme) && !"http".equals(scheme) && !"tel".equals(scheme) && !"mailto".equals(scheme) && !"whatsapp".equals(scheme)) return;
        start(new Intent(Intent.ACTION_VIEW, uri));
    }

    private void start(Intent intent) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_LONG).show();
        }
    }

    private final class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (isShop(request.getUrl())) return false;
            openOutside(request.getUrl());
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap icon) {
            failed = false;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (failed) return;
            // The browser part of Android has no share menu of its own.
            view.evaluateJavascript("navigator.share = async (d) => ReviveApp.share(String(d.title || ''), String(d.url || d.text || ''));", null);
            clearMessage();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) offline();
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame() && response.getStatusCode() >= 500) offline();
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // Android closed the page to free memory: open the shop again instead of closing the app.
            root.removeView(view);
            view.destroy();
            web = null;
            openShop(null);
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (fullscreen != null) {
                callback.onCustomViewHidden();
                return;
            }
            fullscreen = view;
            fullscreenDone = callback;
            view.setBackgroundColor(Color.BLACK);
            root.addView(view);
        }

        @Override
        public void onHideCustomView() {
            if (fullscreen == null) return;
            root.removeView(fullscreen);
            fullscreen = null;
            fullscreenDone.onCustomViewHidden();
        }

        /** Without this Android shows a grey play picture before a video starts. */
        @Override
        public Bitmap getDefaultVideoPoster() {
            return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
        }
    }

    private final class Bridge {
        @JavascriptInterface
        public void share(String title, String url) {
            Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TEXT, url);
            runOnUiThread(() -> start(Intent.createChooser(send, getString(R.string.share))));
        }
    }

    private void offline() {
        failed = true;
        showMessage(R.string.offline_title, R.string.offline_text, R.string.retry, () -> web.reload(), 0, null);
    }

    private void askForUpdate() {
        PackageInfo engine = Build.VERSION.SDK_INT >= 26 ? WebView.getCurrentWebViewPackage() : null;
        String id = engine != null ? engine.packageName : "com.google.android.webview";
        showMessage(R.string.old_title, R.string.old_text,
                R.string.update, () -> openOutside(Uri.parse("https://play.google.com/store/apps/details?id=" + id)),
                R.string.open_browser, () -> openOutside(SHOP));
    }

    private void showMessage(int title, int text, int button, Runnable action, int second, Runnable secondAction) {
        clearMessage();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.BLACK);
        box.setClickable(true);
        int pad = dp(32);
        box.setPadding(pad, pad, pad, pad);
        box.addView(line(title, 22));
        box.addView(line(text, 16));
        box.addView(button(button, action));
        if (second != 0) box.addView(button(second, secondAction));
        message = box;
        root.addView(box, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void clearMessage() {
        if (message != null) root.removeView(message);
        message = null;
    }

    private TextView line(int text, int size) {
        TextView v = new TextView(this);
        v.setText(text);
        v.setTextSize(size);
        v.setTextColor(Color.WHITE);
        v.setGravity(Gravity.CENTER);
        v.setPadding(0, 0, 0, dp(12));
        return v;
    }

    private Button button(int text, Runnable action) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setMinHeight(dp(48));
        b.setOnClickListener(v -> action.run());
        return b;
    }

    private int dp(int n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }

    @Override
    @SuppressWarnings("deprecation") // the newer way does not exist before Android 13
    public void onBackPressed() {
        if (fullscreen != null) ((WebChromeClient) new Chrome()).onHideCustomView();
        else if (message == null && web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        else if (message != null) { // back from the update
            clearMessage();
            openShop(null);
        }
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause(); // stops videos, sound and the 3D shoe
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        getSystemService(ConnectivityManager.class).unregisterNetworkCallback(online);
        if (web != null) {
            root.removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }
}
