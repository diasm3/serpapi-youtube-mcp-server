import { config } from "../config/index.js"
import type { Comment, Comments, Replies, Reply, Search, SearchChannel, SearchPlaylist, SearchVideo, VideoInfo } from "../types/index.js"
import { TtlCache } from "../utils/cache.js"
import { num, rec, recs, str } from "../utils/helpers.js"

// YouTube Data API v3 (official, free quota: 10,000 units a day by default).
// Unit cost: videos / commentThreads / comments = 1, search = 100.
const BASE = "https://www.googleapis.com/youtube/v3"
export const ENABLE_URL = "https://console.cloud.google.com/apis/library/youtube.googleapis.com"

/** The daily quota is used up — the caller may fall back to SerpApi. */
export class QuotaError extends Error {}

// Page tokens from this backend carry the "yt:" prefix so a later call is routed back here.
// Comment tokens also carry the video and sort order, which the API wants again on every page.
const PREFIX = "yt:"
export const isYtToken = (token: string | undefined): boolean => !!token?.startsWith(PREFIX)
const pack = (o: Record<string, unknown>) => PREFIX + Buffer.from(JSON.stringify(o)).toString("base64url")
function unpack(token: string): Record<string, unknown> {
  try {
    const o = rec(JSON.parse(Buffer.from(token.slice(PREFIX.length), "base64url").toString("utf8")))
    if (o) return o
  } catch {
    /* falls through */
  }
  throw new Error("Invalid pageToken. Pass a token exactly as a previous result returned it.")
}

const responses = new TtlCache<Record<string, unknown>>(config.cacheTtlMs, 100)

function fetchFromYouTube(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<Record<string, unknown>> {
  // Key on the request only — never on the API key.
  const key = path + JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)))
  return responses.getOrLoad(key, () => requestYouTube(path, params, config.youtubeApiKey, signal))
}

/** One Data API call. The key travels in a header, so it is never part of a URL or an error message. */
export async function requestYouTube(
  path: string,
  params: Record<string, string>,
  apiKey: string,
  signal?: AbortSignal
): Promise<Record<string, unknown>> {
  if (!apiKey) throw new Error("YOUTUBE_API_KEY is not set.")
  const url = new URL(`${BASE}/${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)

  const timeout = AbortSignal.timeout(config.requestTimeoutMs)
  const response = await fetch(url, {
    headers: { "X-Goog-Api-Key": apiKey },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (response.ok) return body

  const error = rec(body.error)
  const reason = str(recs(error?.errors)?.[0]?.reason) ?? str(error?.status) ?? ""
  // Google's messages can carry HTML links; keep the text only.
  const message = (str(error?.message) ?? response.statusText).replace(/<[^>]+>/g, "").split(apiKey).join("***")
  if (/quotaExceeded|dailyLimitExceeded|rateLimitExceeded/.test(reason)) {
    throw new QuotaError("YouTube Data API quota is used up for today (it resets at midnight Pacific time). A search costs 100 of the 10,000 daily units; other calls cost 1.")
  }
  if (reason === "commentsDisabled") throw new Error("Comments are turned off for this video.")
  if (reason === "videoNotFound") throw new Error("Video not found (it may be private or deleted).")
  if (reason === "commentNotFound") throw new Error("Comment not found (it may have been deleted).")
  if (reason === "accessNotConfigured" || /has not been used in project|is disabled/i.test(message)) {
    throw new Error(`YouTube Data API v3 is not enabled for this key's Google Cloud project. Ask the user to enable it at ${ENABLE_URL} and try again in a minute.`)
  }
  throw new Error(`YouTube Data API error (${response.status}${reason ? ` ${reason}` : ""}): ${message}`)
}

export async function getVideoInfo(videoId: string, signal?: AbortSignal): Promise<VideoInfo> {
  const data = await fetchFromYouTube("videos", { part: "snippet,statistics", id: videoId }, signal)
  const video = recs(data.items)?.[0]
  if (!video) throw new Error("Video not found (it may be private or deleted).")
  const snippet = rec(video.snippet)
  const stats = rec(video.statistics)
  return {
    videoId,
    title: str(snippet?.title),
    viewCount: str(stats?.viewCount),
    publishDate: str(snippet?.publishedAt),
    channelName: str(snippet?.channelTitle),
    commentCount: num(stats?.commentCount), // absent when comments are turned off
  }
}

function toReply(id: unknown, snippet: Record<string, unknown> | undefined): Reply {
  return {
    commentId: str(id) ?? "",
    author: str(snippet?.authorDisplayName) ?? "Anonymous",
    text: str(snippet?.textDisplay) ?? "",
    time: str(snippet?.publishedAt) ?? "",
    likes: num(snippet?.likeCount) ?? 0,
  }
}

export async function getComments(
  videoId: string | undefined,
  limit: number,
  sort: "relevance" | "time",
  pageToken?: string,
  signal?: AbortSignal
): Promise<Comments> {
  const state = pageToken ? unpack(pageToken) : { v: videoId, o: sort }
  const v = str(state.v)
  const o = state.o === "time" ? "time" : "relevance"
  if (!v) throw new Error("This pageToken is not a comments token. Pass url for the first page, or a nextPageToken from getComments.")

  // The API returns exactly `limit` comments and the next token continues after them: nothing is dropped.
  const params: Record<string, string> = { part: "snippet", videoId: v, order: o, maxResults: String(Math.min(limit, 100)), textFormat: "plainText" }
  if (str(state.p)) params.pageToken = str(state.p)!
  const data = await fetchFromYouTube("commentThreads", params, signal)

  const comments: Comment[] = (recs(data.items) ?? []).map((item) => {
    const thread = rec(item.snippet)
    const top = rec(thread?.topLevelComment)
    const replies = num(thread?.totalReplyCount) ?? 0
    const id = str(top?.id) ?? str(item.id) ?? ""
    return { ...toReply(id, rec(top?.snippet)), replies, repliesToken: replies > 0 && id ? pack({ c: id }) : undefined }
  })
  const next = str(data.nextPageToken)
  return { videoId: v, comments, commentCount: comments.length, nextPageToken: next ? pack({ v, o, p: next }) : undefined }
}

export async function getReplies(pageToken: string, signal?: AbortSignal): Promise<Replies> {
  const state = unpack(pageToken)
  const parent = str(state.c)
  if (!parent) throw new Error("This pageToken is not a replies token. Pass the repliesToken of a comment from getComments.")
  const params: Record<string, string> = { part: "snippet", parentId: parent, maxResults: "100", textFormat: "plainText" }
  if (str(state.p)) params.pageToken = str(state.p)!
  const data = await fetchFromYouTube("comments", params, signal)
  const replies = (recs(data.items) ?? []).map((item) => toReply(item.id, rec(item.snippet)))
  const next = str(data.nextPageToken)
  return { parentCommentId: parent, replies, replyCount: replies.length, nextPageToken: next ? pack({ c: parent, p: next }) : undefined }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }
/** search.list returns HTML-escaped titles ("Tom &amp; Jerry", "It&#39;s"). */
export const unescapeHtml = (s: string | undefined): string | undefined =>
  s?.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? all)
  )

/** "PT1H2M3S" → "1:02:03", "PT3M46S" → "3:46". Live streams ("P0D") have no length. */
export function isoDuration(iso: string | undefined): string | undefined {
  const m = iso?.match(/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/)
  if (!m) return undefined
  const hours = Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)
  const minutes = Number(m[3] ?? 0)
  const seconds = String(Number(m[4] ?? 0)).padStart(2, "0")
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`
}

export async function searchYouTube(
  query: string,
  limit: number,
  opts: { gl?: string; hl?: string; sp?: string; pageToken?: string },
  signal?: AbortSignal
): Promise<Search> {
  if (opts.sp) throw new Error("The sp filter needs a SerpApi key; the YouTube Data API backend does not support it. Call again without sp.")
  const params: Record<string, string> = { part: "snippet", q: query, type: "video,channel,playlist", maxResults: String(Math.min(limit, 50)) }
  if (opts.gl) params.regionCode = opts.gl.toUpperCase()
  if (opts.hl) params.relevanceLanguage = opts.hl
  if (opts.pageToken) params.pageToken = opts.pageToken.slice(PREFIX.length)
  const data = await fetchFromYouTube("search", params, signal)
  const items = recs(data.items) ?? []

  // Search results have no views or length; one more call (1 unit) adds them.
  const ids = items.flatMap((i) => str(rec(i.id)?.videoId) ?? [])
  const details = new Map<string, Record<string, unknown>>()
  if (ids.length) {
    const extra = await fetchFromYouTube("videos", { part: "statistics,contentDetails", id: ids.join(",") }, signal)
    for (const v of recs(extra.items) ?? []) if (str(v.id)) details.set(str(v.id)!, v)
  }

  const videos: SearchVideo[] = []
  const channels: SearchChannel[] = []
  const playlists: SearchPlaylist[] = []
  for (const item of items) {
    const id = rec(item.id)
    const snippet = rec(item.snippet)
    const title = unescapeHtml(str(snippet?.title))
    const description = unescapeHtml(str(snippet?.description))
    const videoId = str(id?.videoId)
    const channelId = str(id?.channelId)
    const playlistId = str(id?.playlistId)
    if (!title) continue
    if (videoId) {
      const extra = details.get(videoId)
      videos.push({
        videoId,
        title,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        channelName: unescapeHtml(str(snippet?.channelTitle)),
        published: str(snippet?.publishedAt),
        views: num(rec(extra?.statistics)?.viewCount),
        length: isoDuration(str(rec(extra?.contentDetails)?.duration)),
        description,
      })
    } else if (channelId) {
      channels.push({ name: title, channelId, url: `https://www.youtube.com/channel/${channelId}`, description })
    } else if (playlistId) {
      playlists.push({ title, url: `https://www.youtube.com/playlist?list=${playlistId}`, channelName: unescapeHtml(str(snippet?.channelTitle)) })
    }
  }
  const next = str(data.nextPageToken)
  return {
    videos,
    channels: channels.length ? channels : undefined,
    playlists: playlists.length ? playlists : undefined,
    nextPageToken: next ? PREFIX + next : undefined,
  }
}
