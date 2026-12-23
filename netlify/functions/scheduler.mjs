// Runs every 15 minutes and kicks off the background pipeline. The Help Center is refreshed daily.
export default async () => {
  const site = process.env.SITE_URL || process.env.URL;
  const headers = { 'x-cron-secret': process.env.CRON_SECRET || '' };
  await fetch(`${site}/.netlify/functions/pipeline-background`, { method: 'POST', headers });
  const now = new Date();
  if (now.getUTCHours() === 9 && now.getUTCMinutes() < 15) {
    await fetch(`${site}/.netlify/functions/sync-kb-background`, { method: 'POST', headers });
  }
};

export const config = { schedule: '*/15 * * * *' };
