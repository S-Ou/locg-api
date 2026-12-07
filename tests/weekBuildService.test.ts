import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

type WeekBuildService = typeof import("../src/services/weekBuildService");
type WeekCacheService = typeof import("../src/services/weekCacheService");

const PUBLISHER = "Marvel";
const COMIC_ID = 22222;
const COMIC_SLUG = "invincible-iron-man-1";

const state = {
  server: null as http.Server | null,
  base: "",
  sqliteDir: "",
  listHasComics: true,
  detailOk: true,
};

let services!: WeekBuildService;
let weekCache!: WeekCacheService;
let ready: Promise<void> | null = null;

function isoDateOffsetDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

function listHtml(): string {
  const items = state.listHasComics
    ? `<li class="issue" data-comic="${COMIC_ID}" data-pulls="12" data-community="34">
        <div class="cover"><img src="/images/covers/medium-${COMIC_SLUG}.jpg" /></div>
        <div class="title"><a href="/comic/${COMIC_ID}/${COMIC_SLUG}">Invincible Iron Man #1</a></div>
        <div class="publisher">Marvel</div>
        <div class="date">Dec 7th, 2026</div>
        <div class="price">$4.99</div>
      </li>`
    : "";
  return `<ul id="comic-list-issues">${items}</ul>`;
}

function detailHtml(): string {
  return `<!DOCTYPE html>
<html>
<head>
  <link rel="canonical" href="${state.base}/comic/${COMIC_ID}/${COMIC_SLUG}" />
</head>
<body>
  <h1>Invincible Iron Man <small>#1</small></h1>
  <div class="header-intro"><a>Marvel</a> · <a>Dec 7th, 2026</a></div>
  <div class="listing-description"><p>A canned description.</p></div>
  <div class="cover-art"><img src="/images/covers/large-${COMIC_SLUG}.jpg" /></div>
  <div class="listing-content">
    <div class="row mt-1"><div class="col">Comic · 32 pages · $4.99</div></div>
  </div>
</body>
</html>`;
}

async function setup(): Promise<void> {
  if (ready) return ready;
  ready = (async () => {
    state.sqliteDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "locg-api-week-cache-"),
    );

    const server = http.createServer((req, res) => {
      const url = new URL(
        req.url ?? "/",
        `http://${req.headers.host ?? "127.0.0.1"}`,
      );
      if (url.pathname === "/comic/get_comics") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            statbar: "",
            count: state.listHasComics ? 1 : 0,
            configurator: {},
            list: listHtml(),
            filters_publishers: "",
            reviews_tab: "",
            addons: 0,
          }),
        );
        return;
      }
      if (url.pathname === `/comic/${COMIC_ID}/${COMIC_SLUG}`) {
        if (!state.detailOk) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("not found");
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(detailHtml());
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("not found");
    });

    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    server.unref();
    state.server = server;
    state.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    process.env.LOCG_FETCH_URL = state.base;
    process.env.LOCG_DISPLAY_URL = state.base;
    process.env.SQLITE_PATH = path.join(state.sqliteDir, "week-cache.sqlite");
    process.env.DETAIL_PACING_MS = "0";
    process.env.DETAIL_CONCURRENCY = "8";

    services = await import("@/services/weekBuildService");
    weekCache = await import("@/services/weekCacheService");
  })();
  return ready;
}

process.on("exit", () => {
  if (state.sqliteDir) {
    fs.rmSync(state.sqliteDir, { recursive: true, force: true });
  }
});

test("first build of a past week that collapses to 0 comics is left uncached", async () => {
  await setup();
  state.listHasComics = true;
  state.detailOk = false;

  const result = await services.buildWeek(PUBLISHER, isoDateOffsetDays(-35));

  assert.equal(result.cache, "miss");
  assert.equal(result.comics.length, 0);
  assert.equal(weekCache.getWeek(PUBLISHER, result.week), null);
});

test("healthy first build of a past week is cached and then served frozen", async () => {
  await setup();
  state.listHasComics = true;
  state.detailOk = true;

  const first = await services.buildWeek(PUBLISHER, isoDateOffsetDays(-28));

  assert.equal(first.cache, "miss");
  assert.ok(first.comics.length > 0);
  assert.deepEqual(
    first.comics.map((c) => c.id),
    [COMIC_ID],
  );
  const row = weekCache.getWeek(PUBLISHER, first.week);
  assert.ok(row);
  assert.ok(row.comics.length > 0);

  const second = await services.buildWeek(PUBLISHER, first.week);
  assert.equal(second.cache, "frozen");
  assert.deepEqual(second.comics, row.comics);
});

test("empty first build of a future week is still cached", async () => {
  await setup();
  state.listHasComics = false;
  state.detailOk = true;

  const result = await services.buildWeek(PUBLISHER, isoDateOffsetDays(14));

  assert.equal(result.cache, "miss");
  assert.equal(result.comics.length, 0);
  const row = weekCache.getWeek(PUBLISHER, result.week);
  assert.ok(row);
  assert.deepEqual(row.comics, []);

  state.server?.closeAllConnections();
  state.server?.close();
});
