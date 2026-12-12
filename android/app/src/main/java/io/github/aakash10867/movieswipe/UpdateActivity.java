package io.github.aakash10867.movieswipe;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * In-app updater. The web page opens it with intent://update#Intent;scheme=movieswipe;...;end
 * It downloads the latest APK from the GitHub release and hands it to Android's installer,
 * which shows the usual "Do you want to update this app?" → Update screen.
 */
public class UpdateActivity extends Activity {
    private static final String APK_URL =
            "https://github.com/Aakash10867/movie-swipe/releases/download/apk-latest/MovieSwipe.apk";
    private static final String ACTION_STATUS = "io.github.aakash10867.movieswipe.INSTALL_STATUS";

    private TextView label;
    private ProgressBar bar;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private boolean waitingForUnknownSources = false;
    private boolean started = false;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.parseColor("#0E0E10"));
        box.setPadding(64, 64, 64, 64);
        label = new TextView(this);
        label.setTextColor(Color.WHITE);
        label.setTextSize(18);
        label.setGravity(Gravity.CENTER);
        label.setText("Getting the new version…");
        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        bar.setIndeterminate(true);
        box.addView(label);
        box.addView(bar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        setContentView(box);
        if (ACTION_STATUS.equals(getIntent().getAction())) { handleStatus(getIntent()); return; }
        begin();
    }

    @Override
    protected void onResume() {
        super.onResume();
        // back from the "Install unknown apps" settings screen
        if (waitingForUnknownSources) { waitingForUnknownSources = false; begin(); }
    }

    private void begin() {
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            if (waitingForUnknownSources) return;
            waitingForUnknownSources = true;
            Toast.makeText(this, "Allow Movie Swipe to install updates, then come back", Toast.LENGTH_LONG).show();
            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            return;
        }
        if (started) return;
        started = true;
        new Thread(this::downloadAndInstall).start();
    }

    private void downloadAndInstall() {
        try {
            PackageInstaller pi = getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(getPackageName());
            int id = pi.createSession(params);
            try (PackageInstaller.Session s = pi.openSession(id)) {
                HttpURLConnection c = open(APK_URL);
                long total = c.getContentLengthLong();
                if (total > 0) ui.post(() -> bar.setIndeterminate(false));
                try (InputStream in = c.getInputStream(); OutputStream out = s.openWrite("app.apk", 0, total > 0 ? total : -1)) {
                    byte[] buf = new byte[64 * 1024];
                    long done = 0; int n, last = -1;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n); done += n;
                        if (total > 0) {
                            int pct = (int) (done * 100 / total);
                            if (pct != last) { last = pct; ui.post(() -> { bar.setProgress(pct); label.setText("Downloading update… " + pct + "%"); }); }
                        }
                    }
                    s.fsync(out);
                }
                Intent cb = new Intent(this, UpdateActivity.class).setAction(ACTION_STATUS);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent p = PendingIntent.getActivity(this, 0, cb, flags);
                ui.post(() -> label.setText("Installing…"));
                s.commit(p.getIntentSender());
            }
        } catch (Exception e) {
            fail("Update failed: " + e.getMessage());
        }
    }

    /** follows GitHub's redirect to its download server (and any further hops) */
    private HttpURLConnection open(String url) throws Exception {
        for (int i = 0; i < 6; i++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) { url = c.getHeaderField("Location"); c.disconnect(); continue; }
            if (code != 200) throw new Exception("HTTP " + code);
            return c;
        }
        throw new Exception("too many redirects");
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (ACTION_STATUS.equals(i.getAction())) handleStatus(i);
    }

    private void handleStatus(Intent i) {
        int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) { confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); startActivity(confirm); }
            label.setText("Tap Update to finish");
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            finish();
        } else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            finish(); // they tapped Cancel
        } else {
            fail("Update failed: " + i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        }
    }

    private void fail(String msg) {
        ui.post(() -> { Toast.makeText(this, msg, Toast.LENGTH_LONG).show(); finish(); });
    }
}
