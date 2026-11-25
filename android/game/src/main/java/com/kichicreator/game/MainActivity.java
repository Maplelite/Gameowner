package com.kichicreator.game;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;

/**
 * KichiTale on Android (B11.1; owner, 20 November: "client needs to be real app"). The game's
 * client is inside the APK (assets/play): the WebView opens SITE/play/ and the client's files
 * (the page, /bundle/, /assets/, /fonts/, /brand/) come from the APK, not the network, so the game starts without downloading itself.
 * Sign-in, the game server's routes (/api) and its socket (/ws) go to the live server, on the same
 * address the files claim, so the sign-in cookies work as they do in a browser.
 */
public class MainActivity extends Activity {
  private static final String PREFIX = "/play/";
  private WebView web;
  /** Null until checked: whether the client in the APK is the build the server runs. */
  private volatile Boolean current;

  @SuppressLint("SetJavaScriptEnabled")
  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    web = new WebView(this);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setDatabaseEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setUserAgentString(s.getUserAgentString() + " KichiTaleApp/" + BuildConfig.VERSION_NAME);
    final Uri site = Uri.parse(BuildConfig.SITE);
    web.setWebViewClient(
        new WebViewClient() {
          @Override
          public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!"GET".equals(r.getMethod())) return null;
            if (!site.getHost().equals(u.getHost())) return null;
            String path = u.getPath();
            if (path == null) return null;
            // The page is at /play/; the client's files are at /bundle/, /assets/, /fonts/ and
            // /brand/ from the site's root, as the server serves them.
            String file;
            if (path.startsWith(PREFIX)) file = path.substring(PREFIX.length());
            else if (path.startsWith("/bundle/")
                || path.startsWith("/assets/")
                || path.startsWith("/fonts/")
                || path.startsWith("/brand/")) file = path.substring(1);
            else return null;
            // No service worker: the APK holds the files it would keep.
            if (file.equals("sw.js")) {
              WebResourceResponse none = new WebResourceResponse("text/javascript", null, null);
              none.setStatusCodeAndReasonPhrase(404, "Not Found");
              return none;
            }
            if (!isCurrent()) return null;
            if (file.isEmpty() || file.endsWith("/")) file += "index.html";
            try {
              InputStream in = getAssets().open("play/" + file);
              return new WebResourceResponse(typeOf(file), null, in);
            } catch (IOException missing) {
              // Not in the APK (a file the server makes): from the server.
              return null;
            }
          }
        });
    setContentView(web);
    hideBars();
    if (saved != null) web.restoreState(saved);
    else web.loadUrl(BuildConfig.SITE + PREFIX);
  }

  /**
   * Whether the APK's client is the server's build (build.json). After a server release and
   * before a new APK, the game's files come from the server, so the game always matches it.
   */
  private boolean isCurrent() {
    Boolean c = current;
    if (c != null) return c;
    synchronized (this) {
      if (current != null) return current;
      boolean same = false;
      try {
        String mine = read(getAssets().open("play/build.json"));
        HttpURLConnection h =
            (HttpURLConnection) new URL(BuildConfig.SITE + PREFIX + "build.json").openConnection();
        h.setConnectTimeout(5000);
        h.setReadTimeout(5000);
        same = h.getResponseCode() == 200 && read(h.getInputStream()).trim().equals(mine.trim());
        h.disconnect();
      } catch (IOException offline) {
        // Unreachable: the APK's own files; the server's answer says the rest.
        same = true;
      }
      current = same;
      return same;
    }
  }

  private static String read(InputStream in) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] buf = new byte[4096];
    for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
    in.close();
    return out.toString("UTF-8");
  }

  private static String typeOf(String file) {
    if (file.endsWith(".js") || file.endsWith(".mjs")) return "text/javascript";
    if (file.endsWith(".css")) return "text/css";
    if (file.endsWith(".html")) return "text/html";
    if (file.endsWith(".json")) return "application/json";
    if (file.endsWith(".wasm")) return "application/wasm";
    if (file.endsWith(".svg")) return "image/svg+xml";
    if (file.endsWith(".woff2")) return "font/woff2";
    if (file.endsWith(".webp")) return "image/webp";
    if (file.endsWith(".ogg")) return "audio/ogg";
    String guess = URLConnection.guessContentTypeFromName(file);
    return guess != null ? guess : "application/octet-stream";
  }

  private void hideBars() {
    web.setSystemUiVisibility(
        View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
  }

  @Override
  public void onWindowFocusChanged(boolean focus) {
    super.onWindowFocusChanged(focus);
    if (focus) hideBars();
  }

  @Override
  protected void onSaveInstanceState(Bundle out) {
    super.onSaveInstanceState(out);
    web.saveState(out);
  }

  @Override
  public void onBackPressed() {
    if (web.canGoBack()) web.goBack();
    else super.onBackPressed();
  }
}
