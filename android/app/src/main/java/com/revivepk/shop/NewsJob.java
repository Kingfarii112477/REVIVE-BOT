package com.revivepk.shop;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * About twice a day: has a saved pair become cheaper, or does a new pair fit a saved search? Only for a customer who switched
 * messages on in the shop, and never more than one message in 20 hours.
 */
public class NewsJob extends JobService {
    private static final int JOB = 1;
    private static final int MESSAGE = 1;
    private static final String CHANNEL = "news";
    private static final long HOUR = 3_600_000L;
    private static final int MAX_ANSWER = 20_000;

    private volatile Thread work;

    static SharedPreferences saved(Context context) {
        return context.getSharedPreferences("news", Context.MODE_PRIVATE);
    }

    /** what: the saved pairs and searches as the shop writes them, or empty to stop. */
    static void watch(Context context, String what) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (what == null || what.isEmpty()) {
            saved(context).edit().clear().apply();
            jobs.cancel(JOB);
            return;
        }
        saved(context).edit().putString("watch", what).apply();
        if (jobs.getPendingJob(JOB) != null) return; // starting it again would begin the 12 hours from zero at every visit
        jobs.schedule(new JobInfo.Builder(JOB, new ComponentName(context, NewsJob.class))
                .setPeriodic(12 * HOUR).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build());
    }

    static boolean allowed(Context context) {
        return context.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }

    @Override
    public boolean onStartJob(JobParameters job) {
        work = new Thread(() -> {
            boolean again = false;
            try {
                look();
            } catch (IOException e) {
                again = true; // no answer now: Android tries again later
            } catch (JSONException e) {
                // a strange answer is no news
            }
            jobFinished(job, again);
        });
        work.start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters job) {
        if (work != null) work.interrupt();
        return true;
    }

    private void look() throws IOException, JSONException {
        SharedPreferences saved = saved(this);
        String watch = saved.getString("watch", "");
        if (watch.isEmpty() || !allowed(this) || System.currentTimeMillis() - saved.getLong("at", 0) < 20 * HOUR) return;
        String answer = ask(watch);
        if (answer == null) return;
        JSONObject news = new JSONObject(answer);
        String key = news.optString("key");
        if (news.isNull("title") || key.isEmpty() || key.equals(saved.getString("key", ""))) return;
        tell(news.getString("title"), news.optString("text"));
        saved.edit().putString("key", key).putLong("at", System.currentTimeMillis()).apply();
    }

    private static String ask(String watch) throws IOException {
        URL url = new URL(Uri.parse(BuildConfig.SHOP_URL).buildUpon().path("/api/shop/news").build().toString());
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        try {
            c.setConnectTimeout(20_000);
            c.setReadTimeout(20_000);
            c.setRequestMethod("POST");
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("User-Agent", "RevivePKApp/" + BuildConfig.VERSION_CODE);
            c.setDoOutput(true);
            try (OutputStream out = c.getOutputStream()) {
                out.write(watch.getBytes(StandardCharsets.UTF_8));
            }
            if (c.getResponseCode() >= 500) throw new IOException("answered " + c.getResponseCode());
            if (c.getResponseCode() != 200) return null; // switched off in the shop
            ByteArrayOutputStream text = new ByteArrayOutputStream();
            byte[] part = new byte[4096];
            try (InputStream in = c.getInputStream()) {
                for (int n; (n = in.read(part)) > 0 && text.size() < MAX_ANSWER; ) text.write(part, 0, n);
            }
            return new String(text.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            c.disconnect();
        }
    }

    private void tell(String title, String text) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, getString(R.string.news_channel), NotificationManager.IMPORTANCE_DEFAULT));
            b = new Notification.Builder(this, CHANNEL);
        } else {
            b = new Notification.Builder(this);
        }
        Intent open = new Intent(this, MainActivity.class).putExtra(MainActivity.NEWS, true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        manager.notify(MESSAGE, b.setSmallIcon(R.drawable.ic_note).setContentTitle(title).setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text)).setAutoCancel(true)
                .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build());
    }
}
