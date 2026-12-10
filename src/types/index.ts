import * as z from "zod"

// Output schemas are the single source of truth: they are advertised to clients as
// `outputSchema`, validated by the SDK before a result leaves the server, and the
// TypeScript types below are inferred from them.

export const VideoMetaSchema = z.object({
  id: z.string(),
  title: z.string().optional(),
  channelName: z.string().optional(),
  publishedAt: z.string().optional(),
  viewCount: z.string().optional(),
})

export const TranscriptSchema = z.object({
  videoInfo: VideoMetaSchema,
  language: z.string(),
  text: z.string().describe("Transcript of this part: plain text, or one \"[m:ss] ...\" line per ~30 s with includeTimestamps"),
  startSec: z.number().describe("Where this part starts, in seconds"),
  endSec: z.number().describe("Where this part ends, in seconds"),
  totalSec: z.number().describe("Length of the whole transcript, in seconds"),
  nextStartSec: z.number().optional().describe("Present when more follows: pass as startSec (with the same endSec) for the next part"),
})

export const SortingTokenSchema = z.object({ title: z.string(), token: z.string() })

export const VideoInfoSchema = z.object({
  videoId: z.string(),
  title: z.string().optional(),
  viewCount: z.string().optional(),
  publishDate: z.string().optional(),
  channelName: z.string().optional(),
  commentCount: z.number().optional(),
  commentsNextPageToken: z.string().optional().describe("SerpApi only: pass to getComments as pageToken"),
  commentsSortingTokens: z.array(SortingTokenSchema).optional(),
})

export const ReplySchema = z.object({
  commentId: z.string(),
  author: z.string(),
  text: z.string(),
  time: z.string(),
  likes: z.number(),
})

export const CommentSchema = ReplySchema.extend({
  replies: z.number(),
  repliesToken: z.string().optional().describe("Pass to getCommentReplies as pageToken"),
})

export const CommentsSchema = z.object({
  videoId: z.string(),
  videoTitle: z.string().optional(),
  comments: z.array(CommentSchema),
  commentCount: z.number(),
  nextPageToken: z.string().optional().describe("Pass back as pageToken for the next page"),
})

export const RepliesSchema = z.object({
  parentCommentId: z.string(),
  replies: z.array(ReplySchema),
  replyCount: z.number(),
  nextPageToken: z.string().optional(),
})

// Search results keep only what a model needs to pick and open a result: no thumbnails,
// no provider bookkeeping. Array order is YouTube's ranking.
export const SearchVideoSchema = z.object({
  videoId: z.string(),
  title: z.string(),
  url: z.string(),
  channelName: z.string().optional(),
  published: z.string().optional().describe("\"2 years ago\" (SerpApi, in the hl language) or an ISO date (YouTube Data API)"),
  views: z.number().optional(),
  length: z.string().optional().describe("\"3:46\"; absent for live streams"),
  description: z.string().optional().describe("Snippet, truncated by YouTube"),
  badges: z.array(z.string()).optional().describe("\"CC\", \"4K\", \"New\", ..."),
  chapters: z.array(z.object({ title: z.string(), start: z.number().describe("Seconds") })).optional(),
})

export const SearchChannelSchema = z.object({
  name: z.string(),
  channelId: z.string().optional(),
  handle: z.string().optional(),
  url: z.string().optional(),
  subscribers: z.number().optional(),
  description: z.string().optional(),
})

export const SearchPlaylistSchema = z.object({
  title: z.string(),
  url: z.string(),
  channelName: z.string().optional(),
  videoCount: z.number().optional(),
})

export const SearchSchema = z.object({
  videos: z.array(SearchVideoSchema),
  channels: z.array(SearchChannelSchema).optional(),
  playlists: z.array(SearchPlaylistSchema).optional(),
  nextPageToken: z.string().optional().describe("Pass back as pageToken for the next page"),
})

export type VideoMeta = z.infer<typeof VideoMetaSchema>
export type Transcript = z.infer<typeof TranscriptSchema>
export type VideoInfo = z.infer<typeof VideoInfoSchema>
export type Comment = z.infer<typeof CommentSchema>
export type Reply = z.infer<typeof ReplySchema>
export type Comments = z.infer<typeof CommentsSchema>
export type Replies = z.infer<typeof RepliesSchema>
export type Search = z.infer<typeof SearchSchema>
export type SearchVideo = z.infer<typeof SearchVideoSchema>
export type SearchChannel = z.infer<typeof SearchChannelSchema>
export type SearchPlaylist = z.infer<typeof SearchPlaylistSchema>
