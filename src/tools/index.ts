import type { McpServer } from "@modelcontextprotocol/server"
import * as z from "zod"
import * as serpapi from "../services/serpapi.js"
import * as youtube from "../services/youtube.js"
import { CommentsSchema, RepliesSchema, SearchSchema, TranscriptSchema, VideoInfoSchema } from "../types/index.js"
import { requireVideoId, toolResult } from "../utils/helpers.js"

// Every tool only reads public YouTube data from outside services.
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const

const videoUrl = z.string().min(1).describe("YouTube video URL (watch, youtu.be, shorts, embed, live) or the 11-character video ID")

// Thrown errors become `isError: true` tool results that the model reads, so messages say how to recover.
export function registerTools(server: McpServer): void {
  server.registerTool(
    "getTranscript",
    {
      title: "Get YouTube transcript",
      description:
        "Extract the transcript (captions) of a YouTube video as plain text, with basic video metadata. Set includeTimestamps for per-segment start/duration. Does not need a SerpApi key.",
      inputSchema: z.object({
        url: videoUrl,
        lang: z.string().min(2).default("en").describe("Caption language code: en, ko, ja, es, ..."),
        includeTimestamps: z.boolean().default(false).describe("Also return segments with start time and duration in seconds"),
      }),
      outputSchema: TranscriptSchema,
      annotations: READ_ONLY,
    },
    async ({ url, lang, includeTimestamps }, ctx) =>
      toolResult(await youtube.getTranscript(requireVideoId(url), lang, includeTimestamps, ctx.mcpReq.signal))
  )

  server.registerTool(
    "getVideoInfo",
    {
      title: "Get YouTube video info",
      description:
        "Get YouTube video metadata via SerpApi: title, views, publish date, channel, comment count, and the tokens getComments uses for paging and sorting.",
      inputSchema: z.object({ url: videoUrl }),
      outputSchema: VideoInfoSchema,
      annotations: READ_ONLY,
    },
    async ({ url }, ctx) => toolResult(await serpapi.getVideoInfo(requireVideoId(url), ctx.mcpReq.signal))
  )

  server.registerTool(
    "getComments",
    {
      title: "Get YouTube comments",
      description:
        "Fetch one page of YouTube comments (about 20) via SerpApi. Pass url for the first page, then the returned nextPageToken as pageToken for the next. Each comment's repliesToken goes to getCommentReplies. A limit below the page size drops the rest of that page — nextPageToken always starts at the following page — so keep the default when paging through all comments.",
      inputSchema: z.object({
        url: videoUrl.optional().describe("Video URL or ID — required for the first page"),
        limit: z.number().int().min(1).max(100).default(100).describe("Truncate this page to at most this many comments; the dropped ones are not on the next page"),
        sort: z.enum(["relevance", "time"]).default("relevance").describe("relevance (top comments) or time (newest first); first page only"),
        pageToken: z.string().optional().describe("nextPageToken from a previous getComments result"),
      }),
      outputSchema: CommentsSchema,
      annotations: READ_ONLY,
    },
    async ({ url, limit, sort, pageToken }, ctx) => {
      if (!url && !pageToken) throw new Error("Pass url for the first page, or pageToken for a later page.")
      const videoId = url ? requireVideoId(url) : undefined
      return toolResult(await serpapi.getComments(videoId, limit, sort, pageToken, ctx.mcpReq.signal))
    }
  )

  server.registerTool(
    "getCommentReplies",
    {
      title: "Get replies to a YouTube comment",
      description: "Fetch replies to one YouTube comment via SerpApi, using the repliesToken from a getComments result.",
      inputSchema: z.object({ pageToken: z.string().min(1).describe("repliesToken of a comment (or nextPageToken of a previous replies page)") }),
      outputSchema: RepliesSchema,
      annotations: READ_ONLY,
    },
    async ({ pageToken }, ctx) => toolResult(await serpapi.getReplies(pageToken, ctx.mcpReq.signal))
  )

  server.registerTool(
    "searchYoutube",
    {
      title: "Search YouTube",
      description: "Search YouTube via SerpApi for videos, channels and playlists, in YouTube's ranking order. Pass the returned nextPageToken as pageToken for more results. A limit below the page size drops the rest of that page; the token always starts at the following page.",
      inputSchema: z.object({
        query: z.string().min(1).describe("Search query"),
        limit: z.number().int().min(1).max(50).default(10).describe("Truncate this page to at most this many video results"),
        gl: z.string().optional().describe("Country code: us, kr, jp, ..."),
        hl: z.string().optional().describe("Interface language: en, ko, ja, ..."),
        sp: z.string().optional().describe("YouTube filter parameter (upload date, duration, type, ...)"),
        pageToken: z.string().optional().describe("nextPageToken from a previous search"),
      }),
      outputSchema: SearchSchema,
      annotations: READ_ONLY,
    },
    async ({ query, limit, gl, hl, sp, pageToken }, ctx) =>
      toolResult(await serpapi.searchYouTube(query, limit, { gl, hl, sp, pageToken }, ctx.mcpReq.signal))
  )
}
