import { Router, Request, Response } from "express";
import { fetchComicDetailsFor } from "@/services";
import { ComicRequest } from "@/types";

export const detailsRouter = Router();

export { fetchComicDetailsFor, type DetailResult } from "@/services";

/**
 * @swagger
 * /comic/details:
 *   post:
 *     summary: Get detailed comic information for multiple comics
 *     description: Fetches and parses detailed information about multiple comics from League of Comic Geeks.
 *       Blocked detail pages (HTTP 401/403/429) degrade to list-synthesized details where a
 *       releases-list match exists; 429-degraded comics are re-fetched in the background.
 *     tags:
 *       - Comics
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: array
 *             items:
 *               $ref: '#/components/schemas/ComicRequest'
 *           example:
 *             - comicId: 6731715
 *               title: "one-world-under-doom-6"
 *             - comicId: 6141826
 *               title: "fall-of-the-house-of-x-rise-of-the-powers-of-x-omnibus-hc"
 *               variantId: "8330026"
 *     responses:
 *       200:
 *         description: Successfully retrieved comic details for all requested comics
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 oneOf:
 *                   - $ref: '#/components/schemas/ComicDetails'
 *                   - $ref: '#/components/schemas/ComicError'
 *             example:
 *               - id: 6731715
 *                 title: "One World Under Doom #6"
 *                 issueNumber: "6"
 *                 publisher: "Marvel"
 *                 releaseDate: "2024-06-12"
 *                 coverImage: "https://example.com/covers/6731715.jpg"
 *                 description: "Doctor Doom faces his greatest challenge yet."
 *                 creators:
 *                   writers: ["Al Ewing"]
 *                   artists: ["Leonard Kirk"]
 *                   coverArtists: ["Mateus Manhanini"]
 *                 pageCount: 32
 *                 price: "$4.99"
 *                 variantId: null
 *                 series: "One World Under Doom"
 *                 genres: ["Superhero", "Action"]
 *                 format: "Print Comic"
 *                 rating: "T"
 *                 isVariant: false
 *                 leagueUrl: "https://leagueofcomicgeeks.com/comic/6731715/one-world-under-doom-6"
 *               - error: "Comic not found"
 *                 comicId: 5886165
 *                 title: "moon-knight-fist-of-khonshu-11"
 *       400:
 *         description: Bad request - invalid request body format
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *             examples:
 *               invalid-body:
 *                 summary: Invalid request body format
 *                 value:
 *                   error: "Request body must be an array of comic requests"
 *               invalid-comic-request:
 *                 summary: Invalid comic request format
 *                 value:
 *                   error: "Each comic request must have a numeric comicId and a non-empty title string"
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */
detailsRouter.post("/", async (req: Request, res: Response) => {
  try {
    const comicRequests: ComicRequest[] = req.body;

    // Validate request body
    if (!Array.isArray(comicRequests)) {
      return res.status(400).json({
        error: "Request body must be an array of comic requests",
      });
    }

    if (comicRequests.length === 0) {
      return res.status(400).json({
        error: "Request body must contain at least one comic request",
      });
    }

    // Validate each comic request
    for (const request of comicRequests) {
      if (
        !request ||
        typeof request.comicId !== "number" ||
        !Number.isInteger(request.comicId) ||
        request.comicId <= 0 ||
        !request.title ||
        typeof request.title !== "string" ||
        !request.title.trim()
      ) {
        return res.status(400).json({
          error:
            "Each comic request must have a numeric comicId and a non-empty title string",
        });
      }
    }

    console.log(`Processing ${comicRequests.length} comic requests`);

    res.json(await fetchComicDetailsFor(comicRequests));
  } catch (error) {
    console.error("Error processing comic details requests:", error);

    const statusCode = (error as any)?.status || 500;
    const message =
      error instanceof Error ? error.message : "Unknown error occurred";

    res.status(statusCode).json({
      error: message,
    });
  }
});
