package uk.kypopete.planner;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Downloads a release APK (GitHub or the app's Cloudflare Worker) and hands it to Android's package installer.
 * Android always shows its own "Update this app?" confirmation; the first time it also asks the
 * user to allow "Install unknown apps" for Planner.
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url");
        if (!trusted(url)) {
            call.reject("Refusing to download an update from " + url);
            return;
        }
        Context ctx = getContext();
        if (!ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            call.reject("Allow “Install unknown apps” for Planner, come back and tap Install again.");
            return;
        }
        new Thread(() -> {
            try {
                File dir = new File(ctx.getCacheDir(), "updates");
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
                File apk = new File(dir, "planner-update.apk");
                download(url, apk);
                getActivity().runOnUiThread(() -> {
                    try {
                        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
                        Intent i = new Intent(Intent.ACTION_VIEW);
                        i.setDataAndType(uri, "application/vnd.android.package-archive");
                        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                        ctx.startActivity(i);
                        call.resolve();
                    } catch (Exception e) {
                        call.reject("Couldn't open the installer: " + e.getMessage());
                    }
                });
            } catch (Exception e) {
                call.reject("Download failed: " + e.getMessage());
            }
        }).start();
    }

    /** Updates come from GitHub Releases or from this app's own Cloudflare Worker (host fixed at build time). */
    private static boolean trusted(String url) {
        if (url == null) return false;
        if (url.startsWith("https://github.com/")) return true;
        try {
            URL u = new URL(url);
            return "https".equals(u.getProtocol()) && !BuildConfig.UPDATE_HOST.isEmpty() && BuildConfig.UPDATE_HOST.equalsIgnoreCase(u.getHost());
        } catch (IOException e) {
            return false;
        }
    }

    private void download(String start, File out) throws IOException {
        String u = start;
        HttpURLConnection c = null;
        for (int hop = 0; hop < 8; hop++) { // GitHub redirects to its CDN host
            c = (HttpURLConnection) new URL(u).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new IOException("Redirect without location");
                u = new URL(new URL(u), loc).toString();
                if (!u.startsWith("https://")) throw new IOException("Insecure redirect");
                continue;
            }
            if (code != 200) throw new IOException("HTTP " + code);
            break;
        }
        if (c == null) throw new IOException("Too many redirects");
        long total = c.getContentLengthLong();
        int lastPct = -1;
        try (InputStream in = c.getInputStream(); OutputStream os = new FileOutputStream(out)) {
            byte[] buf = new byte[64 * 1024];
            long got = 0;
            int n;
            while ((n = in.read(buf)) > 0) {
                os.write(buf, 0, n);
                got += n;
                if (total > 0) {
                    int pct = (int) (got * 100 / total);
                    if (pct != lastPct) {
                        lastPct = pct;
                        JSObject p = new JSObject();
                        p.put("percent", pct);
                        notifyListeners("progress", p);
                    }
                }
            }
        } finally {
            c.disconnect();
        }
    }
}
