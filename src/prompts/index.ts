import type { McpServer } from "@modelcontextprotocol/server"
import * as z from "zod"
import { ICONS } from "../icons.js"

// Prompt arguments arrive as strings (that is how hosts collect them, e.g. after a slash command).
const answerIn = (language?: string) =>
  language?.trim() ? `Write the answer in ${language.trim()}.` : "Write the answer in the language the user writes in."

const count = (value: string | undefined, fallback: number, max: number) => {
  const n = Number.parseInt(value ?? "", 10)
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback
}

const user = (text: string) => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text } }] })

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "summarize-video",
    {
      title: "Summarize a YouTube video",
      description: "Read a video's whole transcript and summarize it, with links to the key moments.",
      argsSchema: z.object({
        url: z.string().describe("YouTube video URL or ID"),
        language: z.string().optional().describe("Language of the summary (default: yours)"),
        captionLang: z.string().optional().describe("Caption language code to read: en, ko, ja, ... (default: en)"),
      }),
      icons: ICONS,
    },
    ({ url, language, captionLang }) =>
      user(
        [
          `Summarize this YouTube video: ${url}`,
          "",
          `1. Call getTranscript with includeTimestamps: true and lang: "${captionLang?.trim() || "en"}". If there is no transcript in that language, try the video's likely spoken language.`,
          "2. While the result has nextStartSec, call again with startSec set to it, until you have read the whole video.",
          "3. Reply with: a one-paragraph overview; the main points as a list, each with its timestamp as a link (https://youtu.be/VIDEO_ID?t=SECONDS); and any concrete facts, numbers, tools or recommendations the speaker gives.",
          "Base everything on the transcript; do not add claims that are not in it.",
          answerIn(language),
        ].join("\n")
      )
  )

  server.registerPrompt(
    "analyze-comments",
    {
      title: "Analyze YouTube comments",
      description: "Collect several pages of a video's comments and report what viewers think: themes, sentiment, praise, complaints and requests.",
      argsSchema: z.object({
        url: z.string().describe("YouTube video URL or ID"),
        pages: z.string().optional().describe("Pages of ~20 comments to read, 1-10 (default 3). Each page uses one SerpApi credit"),
        language: z.string().optional().describe("Language of the report (default: yours)"),
      }),
      icons: ICONS,
    },
    ({ url, pages, language }) => {
      const n = count(pages, 3, 10)
      return user(
        [
          `Analyze the viewer comments on this YouTube video: ${url}`,
          "",
          `1. Call getComments with the url (sort: relevance), then follow nextPageToken until you have read ${n} page${n > 1 ? "s" : ""} or there are no more.`,
          "2. For the 2-3 comments with the most replies, call getCommentReplies with their repliesToken to see the discussion.",
          "3. Report: overall sentiment; the main themes, each with how often it comes up and one or two representative quotes (with like counts); praise; complaints; questions and feature requests; and anything surprising.",
          "Say how many comments the report is based on. Quote comments as written; do not invent any.",
          answerIn(language),
        ].join("\n")
      )
    }
  )

  server.registerPrompt(
    "research-topic",
    {
      title: "Research a topic on YouTube",
      description: "Search YouTube for a topic, read the transcripts of the most relevant videos and compare what they say.",
      argsSchema: z.object({
        topic: z.string().describe("What to research"),
        videos: z.string().optional().describe("How many videos to read, 1-8 (default 4)"),
        region: z.string().optional().describe("Country code for the search: us, kr, jp, ... (default: none)"),
        language: z.string().optional().describe("Language of the report (default: yours)"),
      }),
      icons: ICONS,
    },
    ({ topic, videos, region, language }) => {
      const n = count(videos, 4, 8)
      const gl = region?.trim() ? `, gl: "${region.trim()}"` : ""
      return user(
        [
          `Research this topic using YouTube: ${topic}`,
          "",
          `1. Call searchYoutube with query: ${JSON.stringify(topic)}${gl}. Pick the ${n} most relevant, substantive videos (prefer views, recency and a clear match to the topic; skip duplicates and pure promotion).`,
          "2. For each, call getTranscript with includeTimestamps: true, following nextStartSec until the transcript is complete. Use the video's spoken language for lang.",
          "3. Report: where the videos agree; where they disagree or differ in approach; points only one video makes; and practical takeaways. Cite each claim with the video title and a timestamp link (https://youtu.be/VIDEO_ID?t=SECONDS).",
          "End with a table of the videos you used: title, channel, length, views, and a one-line verdict.",
          answerIn(language),
        ].join("\n")
      )
    }
  )
}
