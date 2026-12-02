import { Router, Request, Response } from "express";

import { buildWeek } from "@/services";

export const weekRouter = Router();

/**
 * @swagger
 * /comic/week:
 *   get:
 *     summary: Get a publisher's comic week
 *     description: |
 *       Returns fully detailed comics for a publisher's release week (the Monday
 *       containing the requested date). Weeks are snapshotted in a local cache
 *       after the first build. Past weeks are served frozen without re-querying
 *       League of Comic Geeks. The current week and upcoming (future) weeks are
 *       diffed against a cheap releases-list check and only stale or degraded
 *       comics are re-fetched — future weeks are also pre-built and kept fresh
 *       by a background warm-up scheduler. If the releases-list check or the
 *       detail rebuild fails for a current or future week and a snapshot
 *       exists, the snapshot is served as `stale`.
 *     tags:
 *       - Comics
 *     parameters:
 *       - in: query
 *         name: publisher
 *         required: true
 *         schema:
 *           type: string
 *         description: |
 *           Publisher ID to filter by. Popular publishers:
 *           * 1 - DC Comics
 *           * 2 - Marvel Comics
 *           * 5 - Dark Horse Comics
 *           * 6 - IDW Publishing
 *           * 7 - Image Comics
 *           * 12 - Dynamite
 *           * 13 - BOOM! Studios
 *           * 20 - VIZ Media
 *           * 21 - Archie Comics
 *           * 29 - Oni Press
 *       - in: query
 *         name: date
 *         schema:
 *           type: string
 *           format: date
 *         description: Any date inside the requested week (YYYY-MM-DD format). Defaults to the current date.
 *     responses:
 *       200:
 *         description: Successfully retrieved the comic week
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 publisher:
 *                   type: string
 *                   description: The publisher ID that was requested
 *                 week:
 *                   type: string
 *                   format: date
 *                   description: The Monday anchor date of the week (YYYY-MM-DD)
 *                 cache:
 *                   type: string
 *                   enum: [frozen, hit, miss, stale]
 *                   description: |
 *                     frozen - immutable past-week snapshot served from cache;
 *                     hit - current or future week rebuilt from cache with diff/heal;
 *                     miss - week built fresh;
 *                     stale - snapshot served because the releases-list check
 *                     or detail rebuild failed
 *                 comics:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/ComicDetails'
 *       400:
 *         description: Bad request - missing publisher query parameter
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */
weekRouter.get("/", async (req: Request, res: Response) => {
  try {
    const { publisher, date } = req.query;
    if (!publisher || typeof publisher !== "string") {
      return res.status(400).json({ error: "publisher query parameter is required" });
    }
    const dateStr = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
    res.json(await buildWeek(publisher, dateStr));
  } catch (error) {
    console.error("Error building comic week:", error);
    res.status(500).json({
      error: "Failed to build comic week",
      message: error instanceof Error ? error.message : "Unknown error",
    });
  }
});
