import { Organization } from '../models';
import { DEMO_ORG_SLUG, seedDemo } from './seed-demo';

type Log = (msg: string) => void;
const DAY = 24 * 3600 * 1000;
const IST_OFFSET = 330 * 60 * 1000;

/** Milliseconds until the next hour:00 in India. */
export function msUntilIstHour(hour: number, now = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET);
  const next = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), hour, 0, 0) - IST_OFFSET;
  return next > now.getTime() ? next - now.getTime() : next + DAY - now.getTime();
}

/** Creates the demo company if it is missing. */
export async function ensureDemo(log: Log) {
  await seedDemo({ log });
}

/**
 * Public demos get edited by visitors: recreate the demo company once a day. A free Render
 * instance sleeps when idle, so a timer alone is not enough; on start-up, a demo company older
 * than a day is recreated too. Only the demo company is touched.
 */
export async function startDailyDemoReset(hourIst: number, log: Log) {
  const org = await Organization.findOne({ slug: DEMO_ORG_SLUG }, { createdAt: 1 }).lean();
  const created = (org as { createdAt?: Date } | null)?.createdAt;
  if (!org || !created || Date.now() - new Date(created).getTime() > DAY) {
    log('Demo company is missing or older than a day; recreating it.');
    await seedDemo({ reset: true, log });
  }
  const run = async () => {
    try {
      log('Daily demo reset: recreating the demo company.');
      await seedDemo({ reset: true, log });
    } catch (err) {
      log(`Daily demo reset failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    setTimeout(run, msUntilIstHour(hourIst)).unref();
  };
  setTimeout(run, msUntilIstHour(hourIst)).unref();
}
