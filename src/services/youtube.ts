import { getSubtitles, getVideoDetails, type Subtitle } from "youtube-caption-extractor"
import { config } from "../config/index.js"
import type { Transcript, VideoMeta } from "../types/index.js"
import { TtlCache } from "../utils/cache.js"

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

/** One caption with numeric times (seconds). */
export interface Caption {
  start: number
  dur: number
  text: string
}

interface Captions {
  meta: Omit<VideoMeta, "id">
  captions: Caption[]
}

// Paging through a long transcript re-reads the same captions: fetch them once per TTL.
const captionCache = new TtlCache<Captions>(config.cacheTtlMs, 50)

export function toCaptions(subtitles: Subtitle[]): Caption[] {
  return subtitles.flatMap((s) => {
    const text = s.text.replace(/\s+/g, " ").trim()
    const start = Number(s.start)
    const dur = Number(s.dur)
    return text && Number.isFinite(start) ? [{ start, dur: Number.isFinite(dur) ? dur : 0, text }] : []
  })
}

export function fetchCaptions(videoId: string, lang: string, signal?: AbortSignal): Promise<Captions> {
  return captionCache.getOrLoad(`${videoId}|${lang}`, () => loadCaptions(videoId, lang, signal))
}

async function loadCaptions(videoId: string, lang: string, signal?: AbortSignal): Promise<Captions> {
  // One deadline for the whole load (not per request), combined with client cancellation.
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

  const captions = toCaptions(subtitles)
  if (captions.length === 0) {
    signal?.throwIfAborted()
    if (timeout.aborted) throw new Error(`Timed out after ${config.requestTimeoutMs} ms fetching the transcript for ${videoId}.`)
    const why = firstError instanceof Error ? ` (${firstError.message})` : ""
    throw new Error(`No transcript found for ${videoId} in '${lang}'${why}. The video may have no captions in that language — try another code such as en, ko or ja.`)
  }

  const meta = await metaPromise
  return { meta: { ...meta, title: realTitle(title) ?? realTitle(meta.title) }, captions }
}

/** "1:05" or "1:02:05". */
export function clock(sec: number): string {
  const s = Math.floor(sec)
  const [h, m, r] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
  const pad = (n: number) => String(n).padStart(2, "0")
  return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`
}

const LINE_SECONDS = 30 // timestamped mode: one "[m:ss] ..." line per ~30 s of speech

export interface SliceOptions {
  timestamps: boolean
  startSec?: number
  endSec?: number
  maxChars: number
}

export interface Slice {
  text: string
  startSec: number
  endSec: number
  nextStartSec?: number
}

/**
 * The part of a transcript that starts at startSec, ends before endSec and fits in maxChars,
 * cut on caption (or line) boundaries. nextStartSec is where the following part begins.
 */
export function sliceTranscript(captions: Caption[], opts: SliceOptions): Slice {
  const from = opts.startSec ?? 0
  const picked = captions.filter((c) => c.start >= from && (opts.endSec === undefined || c.start < opts.endSec))
  if (picked.length === 0) {
    const last = captions.at(-1)
    const total = last ? Math.ceil(last.start + last.dur) : 0
    throw new Error(`No captions in that time range. This transcript runs from 0 to ${total} s (${clock(total)}).`)
  }

  // Units are what a part is cut on: single captions, or ~30 s lines in timestamped mode.
  const units: Array<{ start: number; end: number; text: string }> = []
  for (const c of picked) {
    const unit = units.at(-1)
    if (opts.timestamps && unit && c.start - unit.start < LINE_SECONDS) {
      unit.text += ` ${c.text}`
      unit.end = Math.max(unit.end, c.start + c.dur)
    } else {
      units.push({ start: c.start, end: c.start + c.dur, text: c.text })
    }
  }

  const sep = opts.timestamps ? "\n" : " "
  const render = (u: (typeof units)[number]) => (opts.timestamps ? `[${clock(u.start)}] ${u.text}` : u.text)
  let text = ""
  let i = 0
  for (; i < units.length; i++) {
    const piece = (i ? sep : "") + render(units[i])
    if (i > 0 && text.length + piece.length > opts.maxChars) break
    text += piece
  }
  const included = units.slice(0, i)
  return {
    text,
    startSec: Math.floor(included[0].start),
    endSec: Math.ceil(Math.max(...included.map((u) => u.end))),
    nextStartSec: i < units.length ? units[i].start : undefined,
  }
}

export interface TranscriptOptions extends SliceOptions {
  lang: string
}

export async function getTranscript(videoId: string, opts: TranscriptOptions, signal?: AbortSignal): Promise<Transcript> {
  const { meta, captions } = await fetchCaptions(videoId, opts.lang, signal)
  const last = captions[captions.length - 1]
  const part = sliceTranscript(captions, opts)
  return {
    videoInfo: { id: videoId, ...meta },
    language: opts.lang,
    ...part,
    totalSec: Math.ceil(last.start + last.dur),
  }
}
