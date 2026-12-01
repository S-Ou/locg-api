import { getCurrentDate, weekAnchor } from "@/utils/dateUtils";
import { listWarmupPublishers } from "./weekCacheService";
import { buildWeek } from "./weekBuildService";

const WARMUP_INTERVAL_MS =
  Number(process.env.WEEK_WARMUP_INTERVAL_MS) || 6 * 60 * 60 * 1000;
const WARMUP_FORWARD_WEEKS =
  Number(process.env.WEEK_WARMUP_FORWARD_WEEKS) || 4;
const WARMUP_INITIAL_DELAY_MS =
  Number(process.env.WEEK_WARMUP_INITIAL_DELAY_MS) || 60 * 1000;

let sweeping = false;

function addWeeks(anchor: string, weeks: number): string {
  const [y, m, d] = anchor.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + 7 * weeks);
  return date.toISOString().slice(0, 10);
}

async function runWarmupSweep(): Promise<void> {
  const publishers = listWarmupPublishers();
  if (publishers.length === 0) {
    console.log("[WeekWarmup] No known publishers yet; skipping sweep");
    return;
  }
  const live = weekAnchor(getCurrentDate());
  const weeks = Array.from({ length: WARMUP_FORWARD_WEEKS + 1 }, (_, i) => addWeeks(live, i));
  console.log(
    `[WeekWarmup] Sweeping ${publishers.length} publisher(s) x ${weeks.length} week(s)`
  );
  for (const publisher of publishers) {
    for (const week of weeks) {
      try {
        const result = await buildWeek(publisher, week);
        console.log(
          `[WeekWarmup] publisher ${publisher} week ${week} ${result.cache} (${result.comics.length} comics)`
        );
      } catch (error) {
        console.warn(`[WeekWarmup] Failed to warm ${publisher}/${week}:`, error);
      }
    }
  }
}

async function sweepIfIdle(): Promise<void> {
  if (sweeping) {
    console.log("[WeekWarmup] Previous sweep still running; skipping");
    return;
  }
  sweeping = true;
  try {
    await runWarmupSweep();
  } catch (error) {
    console.error("[WeekWarmup] Sweep failed:", error);
  } finally {
    sweeping = false;
  }
}

setTimeout(() => void sweepIfIdle(), WARMUP_INITIAL_DELAY_MS).unref?.();
setInterval(() => void sweepIfIdle(), WARMUP_INTERVAL_MS).unref?.();
