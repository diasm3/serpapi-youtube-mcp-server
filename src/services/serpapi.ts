import { config } from "../config/index.js"
import type { Comment, Comments, Replies, Reply, Search, SearchChannel, SearchPlaylist, SearchVideo, VideoInfo } from "../types/index.js"
import { TtlCache } from "../utils/cache.js"
import { num, rec, recs, str } from "../utils/helpers.js"

// Identical SerpApi calls within the TTL are answered from memory: no credit, no latency.
const responses = new TtlCache<Record<string, unknown>>(config.cacheTtlMs, 100)

function fetchFromSerpApi(params: Record<string, string>, signal?: AbortSignal): Promise<Record<string, unknown>> {
  // Key on the request parameters only — never on the API key.
  const key = JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)))
  return responses.getOrLoad(key, () => requestSerpApi(params, signal))
}

async function requestSerpApi(params: Record<string, string>, signal?: AbortSignal): Promise<Record<string, unknown>> {
  if (!config.serpApiKey) {
    throw new Error("SERPAPI_KEY is not set. Ask the user to run `npx youtube-data-mcp setup` in a terminal (it saves a key for this server), or to add SERPAPI_KEY or YOUTUBE_API_KEY to the server's environment. Keys: https://serpapi.com/manage-api-key")
  }
  const url = new URL(config.serpApiBaseUrl)
  for (const [k, v] of Object.entries({ ...params, api_key: config.serpApiKey })) url.searchParams.set(k, v)

  const timeout = AbortSignal.timeout(config.requestTimeoutMs)
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
  // SerpApi answers 200 with an `error` string when a search or page is simply empty — that is a result, not a failure.
  const empty = response.ok && typeof body.error === "string" && /returned any results|no results/i.test(body.error)
  if (!empty && (!response.ok || typeof body.error === "string")) {
    // Bad key, quota, bad parameters. Never echo the request URL (it carries the key).
    throw new Error(`SerpApi error (${response.status}): ${str(body.error) ?? response.statusText}`)
  }
  return body
}

export async function getVideoInfo(videoId: string, signal?: AbortSignal): Promise<VideoInfo> {
  const data = await fetchFromSerpApi({ engine: "youtube_video", v: videoId }, signal)
  const sorting = recs(data.comments_sorting_token)
    ?.map((t) => ({ title: str(t.title) ?? "", token: str(t.token) ?? "" }))
    .filter((t) => t.token)

  return {
    videoId,
    title: str(data.title),
    viewCount: str(data.views ?? data.extracted_views),
    publishDate: str(data.published_date),
    channelName: str(rec(data.channel)?.name),
    commentCount: num(data.extracted_comment_count),
    commentsNextPageToken: str(data.comments_next_page_token),
    commentsSortingTokens: sorting?.length ? sorting : undefined,
  }
}

function toReply(c: Record<string, unknown>): Reply {
  return {
    commentId: str(c.comment_id) ?? "",
    author: str(rec(c.channel)?.name) ?? "Anonymous",
    text: str(c.content) ?? "",
    time: str(c.published_date) ?? "",
    likes: num(c.extracted_vote_count) ?? 0,
  }
}

export async function getComments(
  videoId: string | undefined,
  limit: number,
  sort: "relevance" | "time",
  pageToken?: string,
  signal?: AbortSignal
): Promise<Comments> {
  let token = pageToken
  if (!token && videoId) {
    const info = await getVideoInfo(videoId, signal)
    token = info.commentsNextPageToken
    if (sort === "time") {
      token = info.commentsSortingTokens?.find((t) => /newest/i.test(t.title))?.token ?? token
    }
  }
  if (!token) throw new Error("This video has no comments, or comments are turned off.")

  const data = await fetchFromSerpApi({ engine: "youtube_video", next_page_token: token }, signal)
  const comments: Comment[] = (recs(data.comments) ?? []).slice(0, limit).map((c) => ({
    ...toReply(c),
    replies: num(c.replies_count) ?? 0,
    repliesToken: str(c.replies_next_page_token),
  }))

  return {
    videoId: str(data.video_id) ?? videoId ?? "",
    videoTitle: str(data.title),
    comments,
    commentCount: comments.length,
    nextPageToken: str(data.comments_next_page_token),
  }
}

export async function getReplies(pageToken: string, signal?: AbortSignal): Promise<Replies> {
  const data = await fetchFromSerpApi({ engine: "youtube_video", next_page_token: pageToken }, signal)
  const replies = (recs(data.replies) ?? []).map(toReply)
  return {
    parentCommentId: str(data.comment_parent_id) ?? "",
    replies,
    replyCount: replies.length,
    nextPageToken: str(data.replies_next_page_token),
  }
}

export async function searchYouTube(
  query: string,
  limit: number,
  opts: { gl?: string; hl?: string; sp?: string; pageToken?: string },
  signal?: AbortSignal
): Promise<Search> {
  const params: Record<string, string> = { engine: "youtube", search_query: query }
  if (opts.gl) params.gl = opts.gl
  if (opts.hl) params.hl = opts.hl
  // SerpApi pages YouTube results through `sp`, so a page token replaces the filter.
  const sp = opts.pageToken || opts.sp // "" must not drop the filter
  if (sp) params.sp = sp

  const data = await fetchFromSerpApi(params, signal)
  const videos = (recs(data.video_results) ?? []).flatMap((v) => toSearchVideo(v) ?? []).slice(0, limit)
  const channels = (recs(data.channel_results) ?? []).flatMap((c) => toSearchChannel(c) ?? [])
  const playlists = (recs(data.playlist_results) ?? []).flatMap((p) => toSearchPlaylist(p) ?? [])

  return {
    videos,
    channels: channels.length ? channels : undefined,
    playlists: playlists.length ? playlists : undefined,
    nextPageToken: str(rec(data.pagination)?.next_page_token),
  }
}

const nonEmpty = <T>(a: T[] | undefined): T[] | undefined => (a?.length ? a : undefined)

function toSearchVideo(v: Record<string, unknown>): SearchVideo | undefined {
  const videoId = str(v.video_id)
  const title = str(v.title)
  if (!videoId || !title) return undefined
  return {
    videoId,
    title,
    url: str(v.link) ?? `https://www.youtube.com/watch?v=${videoId}`,
    channelName: str(rec(v.channel)?.name),
    published: str(v.published_date),
    views: num(v.views),
    length: str(v.length),
    description: str(v.description),
    badges: nonEmpty(Array.isArray(v.extensions) ? v.extensions.flatMap((e) => str(e) ?? []) : undefined),
    chapters: nonEmpty(
      recs(v.chapters)?.flatMap((c) => {
        const t = str(c.title)
        const start = num(c.time_start)
        return t && start !== undefined ? [{ title: t, start }] : []
      })
    ),
  }
}

function toSearchChannel(c: Record<string, unknown>): SearchChannel | undefined {
  const name = str(c.title)
  if (!name) return undefined
  return {
    name,
    channelId: str(c.channel_id),
    handle: str(c.handle),
    url: str(c.link),
    subscribers: num(c.subscribers),
    description: str(c.description),
  }
}

function toSearchPlaylist(p: Record<string, unknown>): SearchPlaylist | undefined {
  const title = str(p.title)
  const url = str(p.link)
  if (!title || !url) return undefined
  return { title, url, channelName: str(rec(p.channel)?.name), videoCount: num(p.video_count) }
}
