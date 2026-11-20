// Dev stand-in for Cloud Scheduler: `npm run dev` runs the cron routes itself, so nothing has to be curled by hand.
// ponytail: fixed intervals, one job at a time; production keeps using Cloud Scheduler.
const EVERY_MINUTE = ["discover", "drafts", "send-queue"];
const EVERY_TEN_MINUTES = ["sync-all"];
const EVERY_HOUR = ["reminders", "link-checks"];

export function register() {
  const secret = process.env.LOCAL_CRON_SECRET;
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "development" || !secret) return;

  const base = `http://localhost:${process.env.PORT ?? 3000}/api/cron/`;
  let busy = false;
  const run = async (jobs: string[]) => {
    if (busy) return;
    busy = true;
    for (const job of jobs) {
      try {
        const res = await fetch(base + job, { method: "POST", headers: { "x-local-cron": secret } });
        console.log(`[dev cron] ${job} ${res.status} ${(await res.text()).slice(0, 200)}`);
      } catch (err) {
        console.error(`[dev cron] ${job} failed`, err);
      }
    }
    busy = false;
  };

  // One timer, so slower jobs never fire at the same moment as the minute jobs, lose the `busy` check and get skipped.
  // ponytail: a tick that lands while a run is still busy is skipped whole; its slower jobs wait for their next turn.
  let tick = 0;
  const runTick = () => {
    const n = tick++;
    run([...(n % 60 === 0 ? EVERY_HOUR : []), ...(n % 10 === 0 ? EVERY_TEN_MINUTES : []), ...EVERY_MINUTE]);
  };
  setTimeout(runTick, 10_000);
  setInterval(runTick, 60_000);
}
