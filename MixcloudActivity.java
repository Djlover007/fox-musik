package de.foxmusik.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;

// Mixcloud-Seite zum Anmelden und fuer private Playlists. Das Passwort gibt man nur auf der Mixcloud-Seite ein,
// Fox Musik liest es nicht. Die Cookies gelten danach auch fuer den eingebetteten Mixcloud-Player.
public class MixcloudActivity extends Activity {

    private WebView web;

    static boolean isMixcloud(String url) {
        try {
            Uri u = Uri.parse(url);
            String h = u.getHost();
            return "https".equals(u.getScheme()) && h != null && (h.equals("mixcloud.com") || h.endsWith(".mixcloud.com"));
        } catch (Exception e) {
            return false;
        }
    }

    // Nur die Mixcloud-Cookies loeschen, damit Spotify und Neowake angemeldet bleiben
    static void logout() {
        CookieManager cm = CookieManager.getInstance();
        String[] hosts = { "www.mixcloud.com", "app.mixcloud.com", "player-widget.mixcloud.com", "mixcloud.com" };
        for (String h : hosts) {
            String all = cm.getCookie("https://" + h + "/");
            if (all == null) {
                continue;
            }
            for (String c : all.split(";")) {
                String name = c.split("=")[0].trim();
                String gone = name + "=; Max-Age=0; Path=/; Secure";
                cm.setCookie("https://" + h + "/", gone);
                cm.setCookie("https://" + h + "/", gone + "; Domain=.mixcloud.com");
            }
        }
        cm.flush();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setFitsSystemWindows(true);
        Button done = new Button(this);
        done.setText("Fertig – zurück zu Fox Musik");
        done.setGravity(Gravity.CENTER);
        done.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                finish();
            }
        });
        box.addView(done, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        web = new WebView(this);
        box.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(box);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                String scheme = req.getUrl().getScheme();
                if ("https".equals(scheme) || "http".equals(scheme)) {
                    return false;
                }
                // z. B. mixcloud:// oder intent://: hier bleiben statt Fehlerseite
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                CookieManager.getInstance().flush();
            }
        });
        String url = getIntent().getStringExtra("url");
        web.loadUrl(isMixcloud(url) ? url : "https://www.mixcloud.com/");
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        CookieManager.getInstance().flush();
        if (web != null) {
            web.destroy();
        }
        super.onDestroy();
    }
}
