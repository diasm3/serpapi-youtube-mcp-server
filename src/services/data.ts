import { config } from "../config/index.js"
import type { Comments, Replies, Search, VideoInfo } from "../types/index.js"
import * as serpapi from "./serpapi.js"
import * as ytapi from "./ytapi.js"

// Video info, comments and search come from the YouTube Data API (YOUTUBE_API_KEY) or SerpApi
// (SERPAPI_KEY). With both keys the Data API goes first — it is official and has a free daily
// quota — and SerpApi takes over when that quota runs out or a call needs something only it has.

export const NO_KEY =
  "No API key is set. Ask the user to run `npx youtube-data-mcp setup` in a terminal (it saves a free YouTube Data API key or a SerpApi key for this server), or to add YOUTUBE_API_KEY or SERPAPI_KEY to the server's environment."

type Backend = typeof ytapi | typeof serpapi

/** A page token goes back to the backend that issued it; a first call goes to the preferred one. */
function backendFor(token?: string): Backend {
  if (token) {
    const yt = ytapi.isYtToken(token)
    if (yt && !config.youtubeApiKey) throw new Error("This pageToken came from the YouTube Data API, but YOUTUBE_API_KEY is no longer set. Start again from the first page.")
    if (!yt && !config.serpApiKey) throw new Error("This pageToken came from SerpApi, but SERPAPI_KEY is not set. Start again from the first page.")
    return yt ? ytapi : serpapi
  }
  if (config.youtubeApiKey) return ytapi
  if (config.serpApiKey) return serpapi
  throw new Error(NO_KEY)
}

/** First-page calls move to SerpApi when the Data API quota is used up and a SerpApi key exists. */
async function withQuotaFallback<T>(token: string | undefined, call: (b: Backend) => Promise<T>): Promise<T> {
  const backend = backendFor(token)
  try {
    return await call(backend)
  } catch (error) {
    if (error instanceof ytapi.QuotaError && !token && config.serpApiKey) return call(serpapi)
    throw error
  }
}

export const getVideoInfo = (videoId: string, signal?: AbortSignal): Promise<VideoInfo> =>
  withQuotaFallback(undefined, (b) => b.getVideoInfo(videoId, signal))

export const getComments = (
  videoId: string | undefined,
  limit: number,
  sort: "relevance" | "time",
  pageToken?: string,
  signal?: AbortSignal
): Promise<Comments> => withQuotaFallback(pageToken, (b) => b.getComments(videoId, limit, sort, pageToken, signal))

export const getReplies = (pageToken: string, signal?: AbortSignal): Promise<Replies> =>
  backendFor(pageToken).getReplies(pageToken, signal)

export function searchYouTube(
  query: string,
  limit: number,
  opts: { gl?: string; hl?: string; sp?: string; pageToken?: string },
  signal?: AbortSignal
): Promise<Search> {
  // "" is no token. The sp filter is SerpApi-only, so use SerpApi for it when there is a key.
  const token = opts.pageToken || undefined
  if (!token && opts.sp && config.serpApiKey) return serpapi.searchYouTube(query, limit, opts, signal)
  return withQuotaFallback(token, (b) => b.searchYouTube(query, limit, opts, signal))
}
