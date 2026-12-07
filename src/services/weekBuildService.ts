import { getComics } from "./locgService";
import { getWeek, upsertWeek } from "./weekCacheService";
import { fetchComicDetailsFor } from "./comicDetailsService";
import { extractComicData } from "@/utils/htmlParser";
import { dedupeComics } from "@/utils/parsingUtils";
import { getCurrentDate, weekAnchor } from "@/utils/dateUtils";
import type { ComicData, ComicDetails, ComicRequest } from "@/types/locg";

export type WeekCacheStatus = "frozen" | "hit" | "miss" | "stale";

export interface WeekResult {
  publisher: string;
  week: string;
  cache: WeekCacheStatus;
  comics: ComicDetails[];
}

export async function buildWeek(publisher: string, dateStr?: string): Promise<WeekResult> {
  const anchor = weekAnchor(dateStr ?? getCurrentDate());
  const liveAnchor = weekAnchor(getCurrentDate());
  const past = anchor < liveAnchor;
  const cached = getWeek(publisher, anchor);

  // Past weeks: serve the immutable snapshot, never re-query.
  if (cached && past) {
    return { publisher, week: anchor, cache: "frozen", comics: cached.comics };
  }

  // Live and future weeks: cheap, CF-safe overview list is always checked.
  const params: Record<string, string | string[]> = { "publisher[]": [publisher] };
  if (anchor !== liveAnchor) params.date = anchor;

  let list: ComicData[];

  try {
    list = dedupeComics(extractComicData((await getComics(params)).list));
  } catch (error) {
    if (cached) {
      console.warn(
        `[WeekCache] List fetch failed for ${publisher}/${anchor}; serving stale snapshot (${cached.comics.length} comics)`,
        error,
      );
      // Refresh fetched_at so warm-up publisher discovery stays accurate.
      upsertWeek(publisher, anchor, cached.comics);
      return { publisher, week: anchor, cache: "stale", comics: cached.comics };
    }
    throw error;
  }

  let comics: ComicDetails[];

  if (!cached) {
    comics = collectSuccessful(
      await fetchComicDetailsFor(list.map(toDetailRequest))
    );
  } else {
    // Identity-keyed diff: a list row maps to the cached entry its detail
    // request produces (variants resolve to their parent comic's id on both
    // sides). Cross-page state keys can never agree, so they are not used.
    const identity = (c: ComicData) => String(c.parentId ?? c.id);
    const listKeys = new Set(list.map(identity));
    const cachedIds = new Set(cached.comics.map((c) => String(c.id)));
    const stale = list.filter((c) => !cachedIds.has(identity(c)));
    const healable = new Set(cached.degradedIds.filter((id) => listKeys.has(id)));
    const heal = list.filter(
      (c) => healable.has(identity(c)) && !stale.some((s) => s.id === c.id)
    );
    const work = [...stale, ...heal];
    const fetched =
      work.length > 0
        ? collectSuccessful(await fetchComicDetailsFor(work.map(toDetailRequest)))
        : [];
    const fetchedIds = new Set(fetched.map((c) => String(c.id)));
    comics = [
      ...cached.comics.filter(
        (c) => listKeys.has(String(c.id)) && !fetchedIds.has(String(c.id))
      ),
      ...fetched,
    ];
  }

  // A collapsed rebuild must never destroy a healthy snapshot (dead detail
  // lane): keep and serve the last-good data instead, mirroring stale-serve.
  if (cached && cached.comics.length > 0 && comics.length === 0) {
    console.warn(
      `[WeekCache] Rebuild produced 0 comics for ${publisher}/${anchor}; keeping cached snapshot (${cached.comics.length} comics)`,
    );
    upsertWeek(publisher, anchor, cached.comics);
    return { publisher, week: anchor, cache: "stale", comics: cached.comics };
  }
  if (
    cached &&
    comics.length > 0 &&
    comics.every((c) => c.synthesized === true) &&
    cached.comics.some((c) => c.synthesized !== true)
  ) {
    console.warn(
      `[WeekCache] Rebuild fully degraded for ${publisher}/${anchor}; keeping cached snapshot (${cached.comics.length} comics)`,
    );
    upsertWeek(publisher, anchor, cached.comics);
    return { publisher, week: anchor, cache: "stale", comics: cached.comics };
  }

  // A first build of a past week that collapsed to zero comics must never be
  // cached: the empty row would be served frozen forever with no snapshot to
  // protect or heal. Leave the week uncached so the next crawl retries it.
  if (!cached && past && comics.length === 0) {
    console.warn(
      `[WeekCache] First build of past week ${publisher}/${anchor} produced 0 comics; leaving uncached for retry`,
    );
    return { publisher, week: anchor, cache: "miss", comics };
  }

  upsertWeek(publisher, anchor, comics);
  return { publisher, week: anchor, cache: cached ? "hit" : "miss", comics };
}

function toDetailRequest(c: ComicData): ComicRequest {
  return {
    comicId: c.parentId ?? c.id,
    title: c.titlePath,
    variantId: c.variantId !== undefined ? String(c.variantId) : undefined,
  };
}

function collectSuccessful(results: Awaited<ReturnType<typeof fetchComicDetailsFor>>): ComicDetails[] {
  return results.filter((r): r is ComicDetails => !("error" in r));
}
