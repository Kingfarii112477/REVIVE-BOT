// Scheduled follow-ups and housekeeping. Netlify Server instances scale to
// zero, so timers inside the server can't be relied on; this scheduled
// function calls the server's cron route instead.
export default async () => {
  const base = process.env.URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) {
    console.error('cron: URL or CRON_SECRET is not set');
    return;
  }
  const res = await fetch(`${base}/api/cron/run`, {
    method: 'POST',
    headers: { 'x-cron-secret': secret },
  });
  console.log(`cron: ${res.status} ${await res.text()}`);
};

export const config = { schedule: '*/30 * * * *' };
