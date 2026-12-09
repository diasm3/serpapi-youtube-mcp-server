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

export const TranscriptSegmentSchema = z.object({
  start: z.string().describe("Start time in seconds"),
  duration: z.string().describe("Duration in seconds"),
  text: z.string(),
})

export const TranscriptSchema = z.object({
  videoInfo: VideoMetaSchema,
  language: z.string(),
  fullText: z.string(),
  segments: z.array(TranscriptSegmentSchema).optional().describe("Present when includeTimestamps is true"),
})

export const SortingTokenSchema = z.object({ title: z.string(), token: z.string() })

export const VideoInfoSchema = z.object({
  videoId: z.string(),
  title: z.string().optional(),
  viewCount: z.string().optional(),
  publishDate: z.string().optional(),
  channelName: z.string().optional(),
  commentCount: z.number().optional(),
  commentsNextPageToken: z.string().optional().describe("Pass to getComments as pageToken"),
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

const Rec = z.record(z.string(), z.unknown())

export const SearchSchema = z.object({
  searchMetadata: Rec.optional(),
  searchParameters: Rec.optional(),
  videoResults: z.array(Rec),
  channelResults: z.array(Rec).optional(),
  playlistResults: z.array(Rec).optional(),
  pagination: z
    .object({
      current: z.number().optional(),
      next: z.string().optional(),
      nextPageToken: z.string().optional().describe("Pass back as pageToken for the next page"),
    })
    .optional(),
})

export type VideoMeta = z.infer<typeof VideoMetaSchema>
export type Transcript = z.infer<typeof TranscriptSchema>
export type VideoInfo = z.infer<typeof VideoInfoSchema>
export type Comment = z.infer<typeof CommentSchema>
export type Reply = z.infer<typeof ReplySchema>
export type Comments = z.infer<typeof CommentsSchema>
export type Replies = z.infer<typeof RepliesSchema>
export type Search = z.infer<typeof SearchSchema>
