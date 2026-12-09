import { config } from "../config/index.js"
import type { Comment, Comments, Replies, Reply, Search, VideoInfo } from "../types/index.js"
import { num, rec, recs, str } from "../utils/helpers.js"

async function fetchFromSerpApi(params: Record<string, string>, signal?: AbortSignal): Promise<Record<string, unknown>> {
  if (!config.serpApiKey) {
    throw new Error("SERPAPI_KEY is not set. Add it to the server's environment (get a key at https://serpapi.com).")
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
  const pagination = rec(data.pagination)

  return {
    searchMetadata: rec(data.search_metadata),
    searchParameters: rec(data.search_parameters),
    videoResults: (recs(data.video_results) ?? []).slice(0, limit),
    channelResults: recs(data.channel_results),
    playlistResults: recs(data.playlist_results),
    pagination: pagination
      ? {
          current: num(pagination.current),
          next: str(pagination.next),
          nextPageToken: str(pagination.next_page_token),
        }
      : undefined,
  }
}
