import { getSubtitles, getVideoDetails, type Subtitle } from "youtube-caption-extractor"
import { config } from "../config/index.js"
import type { Transcript, VideoMeta } from "../types/index.js"

const NO_TITLE = "No title found" // placeholder youtube-caption-extractor returns instead of undefined

/** A real title, or undefined for empty / placeholder values. */
export function realTitle(title: string | undefined): string | undefined {
  const t = title?.trim()
  return t && t !== NO_TITLE ? t : undefined
}

const htmlUnescape = (s?: string) =>
  s?.replace(/&(amp|quot|#39|lt|gt);/g, (_, e: string) => ({ amp: "&", quot: '"', "#39": "'", lt: "<", gt: ">" })[e] ?? _)

/** Value of a `"key":"..."` JSON string in the page, properly unescaped (&, \", ...). */
function jsonString(html: string, key: string): string | undefined {
  const raw = html.match(new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.)*")`))?.[1]
  if (!raw) return undefined
  try {
    return JSON.parse(raw) as string
  } catch {
    return undefined
  }
}

/** Basic metadata from a watch page's HTML. */
export function parseWatchPage(html: string): Omit<VideoMeta, "id"> {
  return {
    title: htmlUnescape(html.match(/<meta\s+name="title"\s+content="([^"]+)"/i)?.[1]) ?? jsonString(html, "title"),
    channelName: jsonString(html, "ownerChannelName") ?? htmlUnescape(html.match(/<link\s+itemprop="name"\s+content="([^"]+)"/i)?.[1]),
    publishedAt: jsonString(html, "publishDate"),
    viewCount: html.match(/"viewCount":"(\d+)"/)?.[1],
  }
}

async function fetchVideoMeta(videoId: string, f: typeof fetch): Promise<Omit<VideoMeta, "id">> {
  try {
    const response = await f(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
    })
    return response.ok ? parseWatchPage(await response.text()) : {}
  } catch {
    return {} // metadata is best-effort; the transcript is the result
  }
}

export async function getTranscript(
  videoId: string,
  lang = "en",
  includeTimestamps = false,
  signal?: AbortSignal
): Promise<Transcript> {
  // One deadline for the whole tool call (not per request), combined with client cancellation.
  const timeout = AbortSignal.timeout(config.requestTimeoutMs)
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout
  const f: typeof fetch = (input, init) => fetch(input, { ...init, signal: deadline })

  // The watch page is only for metadata, so fetch it alongside the captions instead of after them.
  const metaPromise = fetchVideoMeta(videoId, f)

  let subtitles: Subtitle[] = []
  let title: string | undefined
  let firstError: unknown
  try {
    const details = await getVideoDetails({ videoID: videoId, lang, fetch: f })
    subtitles = details.subtitles ?? []
    title = details.title
  } catch (error) {
    // Only fall back when the first path failed; if it succeeded with no captions, asking again changes nothing.
    firstError = error
    try {
      subtitles = await getSubtitles({ videoID: videoId, lang, fetch: f })
    } catch {
      /* report the first error below */
    }
  }

  if (subtitles.length === 0) {
    signal?.throwIfAborted()
    if (timeout.aborted) throw new Error(`Timed out after ${config.requestTimeoutMs} ms fetching the transcript for ${videoId}.`)
    const why = firstError instanceof Error ? ` (${firstError.message})` : ""
    throw new Error(`No transcript found for ${videoId} in '${lang}'${why}. The video may have no captions in that language — try another code such as en, ko or ja.`)
  }

  const meta = await metaPromise
  return {
    videoInfo: { id: videoId, ...meta, title: realTitle(title) ?? realTitle(meta.title) },
    language: lang,
    fullText: subtitles.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim(),
    segments: includeTimestamps
      ? subtitles.map((s) => ({ start: String(s.start), duration: String(s.dur), text: s.text }))
      : undefined,
  }
}
