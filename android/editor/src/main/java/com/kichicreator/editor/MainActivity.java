package com.kichicreator.editor;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * The KichiTale editor and Painter on Android (owner, 20 November: "Editor can be site"): the live
 * editor (SITE/editor/) full screen, Painter at /painter/ inside the same app. Pages of the site
 * stay in the app; links elsewhere open the phone's browser. File pickers (an upload, an import)
 * open the phone's own picker.
 */
public class MainActivity extends Activity {
  private static final int PICK = 1;
  private WebView web;
  private ValueCallback<Uri[]> picking;

  @SuppressLint("SetJavaScriptEnabled")
  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    web = new WebView(this);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setDatabaseEnabled(true);
    s.setUserAgentString(s.getUserAgentString() + " KichiEditorApp/" + BuildConfig.VERSION_NAME);
    final String host = Uri.parse(BuildConfig.SITE).getHost();
    web.setWebViewClient(
        new WebViewClient() {
          @Override
          public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (host.equals(u.getHost())) return false;
            startActivity(new Intent(Intent.ACTION_VIEW, u));
            return true;
          }
        });
    web.setWebChromeClient(
        new WebChromeClient() {
          @Override
          public boolean onShowFileChooser(
              WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (picking != null) picking.onReceiveValue(null);
            picking = callback;
            try {
              startActivityForResult(params.createIntent(), PICK);
            } catch (Exception none) {
              picking = null;
              return false;
            }
            return true;
          }
        });
    setContentView(web);
    if (saved != null) web.restoreState(saved);
    else web.loadUrl(BuildConfig.SITE + "/editor/");
  }

  @Override
  protected void onActivityResult(int request, int result, Intent data) {
    if (request == PICK && picking != null) {
      picking.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
      picking = null;
      return;
    }
    super.onActivityResult(request, result, data);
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
