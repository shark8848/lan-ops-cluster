package com.ikc.lanops;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;

/**
 * LAN Ops Mobile（独立运行版）。
 *
 * 页面与业务内核全部来自 APK 内置 assets（public/mobile）：
 * - 手机 UI 与 MCP / 任务 / 文件 / 批量 / 审计逻辑运行在 WebView 中；
 * - 原生层只提供 HTTP/流式网络桥、Android Keystore 凭证加密与本机文件存储；
 * - 不依赖 lan-ops-cluster 服务或外部 DeepAgent 服务。
 */
public class MainActivity extends Activity {
    private WebView webView;
    private NativeBridge nativeBridge;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#173f33"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#f2f6f5"));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(false);
        nativeBridge = new NativeBridge(this, webView);
        webView.addJavascriptInterface(nativeBridge, "LanOpsNative");
        setContentView(webView);
        webView.loadUrl("file:///android_asset/index.html");
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "(function(){try{return window.__mobileBack ? window.__mobileBack() : false;}catch(e){return false;}})()",
                value -> {
                    if ("true".equals(value)) return;
                    finish();
                });
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        if (nativeBridge != null) nativeBridge.close();
        if (webView != null) {
            webView.removeJavascriptInterface("LanOpsNative");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
