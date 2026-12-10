import type { McpServer } from "@modelcontextprotocol/server"
import * as z from "zod"
import * as data from "../services/data.js"
import * as youtube from "../services/youtube.js"
import { CommentsSchema, RepliesSchema, SearchSchema, TranscriptSchema, VideoInfoSchema } from "../types/index.js"
import { ICONS } from "../icons.js"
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
        "Read the transcript (captions) of a YouTube video, with basic video metadata. Long transcripts come in parts of about maxChars: when nextStartSec is present, call again with startSec set to it. startSec/endSec also read just one section. includeTimestamps gives one \"[m:ss] ...\" line per ~30 s, for citing or linking moments (https://youtu.be/ID?t=SECONDS). Does not need an API key.",
      inputSchema: z.object({
        url: videoUrl,
        lang: z.string().min(2).default("en").describe("Caption language code: en, ko, ja, es, ..."),
        includeTimestamps: z.boolean().default(false).describe("Prefix each ~30 s line with its [m:ss] start time"),
        startSec: z.number().min(0).optional().describe("Start of the section to read, in seconds (default: beginning)"),
        endSec: z.number().positive().optional().describe("End of the section to read, in seconds (default: end of video)"),
        maxChars: z.number().int().min(1_000).max(200_000).default(20_000).describe("Size of one part; the rest is left for the next call"),
      }),
      outputSchema: TranscriptSchema,
      annotations: READ_ONLY,
      icons: ICONS,
    },
    async ({ url, lang, includeTimestamps, startSec, endSec, maxChars }, ctx) => {
      if (startSec !== undefined && endSec !== undefined && endSec <= startSec) throw new Error("endSec must be greater than startSec.")
      const videoId = requireVideoId(url)
      return toolResult(await youtube.getTranscript(videoId, { lang, timestamps: includeTimestamps, startSec, endSec, maxChars }, ctx.mcpReq.signal))
    }
  )

  server.registerTool(
    "getVideoInfo",
    {
      title: "Get YouTube video info",
      description:
        "Get YouTube video metadata: title, views, publish date, channel and comment count. Needs a YouTube Data API or SerpApi key.",
      inputSchema: z.object({ url: videoUrl }),
      outputSchema: VideoInfoSchema,
      annotations: READ_ONLY,
      icons: ICONS,
    },
    async ({ url }, ctx) => toolResult(await data.getVideoInfo(requireVideoId(url), ctx.mcpReq.signal))
  )

  server.registerTool(
    "getComments",
    {
      title: "Get YouTube comments",
      description:
        "Fetch one page of YouTube comments. Pass url for the first page, then the returned nextPageToken as pageToken for the next. Each comment's repliesToken goes to getCommentReplies. Needs a YouTube Data API or SerpApi key. With the Data API a page holds up to limit comments (max 100). With SerpApi a page holds about 20 and a smaller limit drops the rest of that page — nextPageToken always starts at the following page — so keep the default when paging through all comments.",
      inputSchema: z.object({
        url: videoUrl.optional().describe("Video URL or ID — required for the first page"),
        limit: z.number().int().min(1).max(100).default(100).describe("At most this many comments in this page"),
        sort: z.enum(["relevance", "time"]).default("relevance").describe("relevance (top comments) or time (newest first); first page only"),
        pageToken: z.string().optional().describe("nextPageToken from a previous getComments result"),
      }),
      outputSchema: CommentsSchema,
      annotations: READ_ONLY,
      icons: ICONS,
    },
    async ({ url, limit, sort, pageToken }, ctx) => {
      if (!url && !pageToken) throw new Error("Pass url for the first page, or pageToken for a later page.")
      const videoId = url ? requireVideoId(url) : undefined
      return toolResult(await data.getComments(videoId, limit, sort, pageToken, ctx.mcpReq.signal))
    }
  )

  server.registerTool(
    "getCommentReplies",
    {
      title: "Get replies to a YouTube comment",
      description: "Fetch replies to one YouTube comment, using the repliesToken from a getComments result.",
      inputSchema: z.object({ pageToken: z.string().min(1).describe("repliesToken of a comment (or nextPageToken of a previous replies page)") }),
      outputSchema: RepliesSchema,
      annotations: READ_ONLY,
      icons: ICONS,
    },
    async ({ pageToken }, ctx) => toolResult(await data.getReplies(pageToken, ctx.mcpReq.signal))
  )

  server.registerTool(
    "searchYoutube",
    {
      title: "Search YouTube",
      description: "Search YouTube for videos, channels and playlists, in YouTube's ranking order. Needs a YouTube Data API or SerpApi key (a Data API search costs 100 of the 10,000 free daily units). Pass the returned nextPageToken as pageToken for more results. A limit below the page size drops the rest of that page; the token always starts at the following page.",
      inputSchema: z.object({
        query: z.string().min(1).describe("Search query"),
        limit: z.number().int().min(1).max(50).default(10).describe("Truncate this page to at most this many video results"),
        gl: z.string().optional().describe("Country code: us, kr, jp, ..."),
        hl: z.string().optional().describe("Interface language: en, ko, ja, ..."),
        sp: z.string().optional().describe("YouTube filter parameter (upload date, duration, type, ...); SerpApi only"),
        pageToken: z.string().optional().describe("nextPageToken from a previous search"),
      }),
      outputSchema: SearchSchema,
      annotations: READ_ONLY,
      icons: ICONS,
    },
    async ({ query, limit, gl, hl, sp, pageToken }, ctx) =>
      toolResult(await data.searchYouTube(query, limit, { gl, hl, sp, pageToken }, ctx.mcpReq.signal))
  )
}
