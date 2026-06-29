// workers/daily-mentions/src/index.ts
import { sendDailyStaffMentions } from '../../../functions/api/lib/discord';

interface Env {
  DB: D1Database;
  DISCORD_WEBHOOK_URL?: string;
}

/** Returns today's date string in Asia/Tokyo (YYYY-MM-DD). */
function todayJstDateString(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
}

export default {
  /** Sends Discord mentions to print staff with reservations today (6:00 JST). */
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await sendDailyStaffMentions(env.DISCORD_WEBHOOK_URL, env.DB, todayJstDateString());
  },
};
