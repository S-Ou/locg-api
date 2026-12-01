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
    const listState = new Map(list.map((c) => [String(c.id), listStateKey(c)]));
    const cachedState = new Map(cached.comics.map((c) => [String(c.id), detailStateKey(c)]));
    const stale = list.filter((c) => listState.get(String(c.id)) !== cachedState.get(String(c.id)));
    const healable = new Set(cached.degradedIds.filter((id) => listState.has(id)));
    const heal = list.filter(
      (c) => healable.has(String(c.id)) && !stale.some((s) => s.id === c.id)
    );
    const work = [...stale, ...heal];
    const fetched =
      work.length > 0
        ? collectSuccessful(await fetchComicDetailsFor(work.map(toDetailRequest)))
        : [];
    const fetchedIds = new Set(fetched.map((c) => String(c.id)));
    comics = [
      ...cached.comics.filter(
        (c) =>
          listState.has(String(c.id)) &&
          listState.get(String(c.id)) === cachedState.get(String(c.id)) &&
          !fetchedIds.has(String(c.id))
      ),
      ...fetched,
    ];
  }

  upsertWeek(publisher, anchor, comics);
  return { publisher, week: anchor, cache: cached ? "hit" : "miss", comics };
}

function normalizeDate(d: Date | string): string {
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  return String(d);
}

function listStateKey(c: ComicData): string {
  return `${c.title}|${normalizeDate(c.date)}|${c.price}`;
}

function detailStateKey(c: ComicDetails): string {
  return `${c.title}|${normalizeDate(c.releaseDate)}|${c.price}`;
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
