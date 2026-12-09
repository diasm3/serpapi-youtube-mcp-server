const VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/
const VIDEO_URL_PATTERNS = [
  /youtube\.com\/watch\?(?:.*&)?v=([a-zA-Z0-9_-]{11})/,
  /youtube\.com\/(?:embed|v|shorts|live)\/([a-zA-Z0-9_-]{11})/,
  /youtu\.be\/([a-zA-Z0-9_-]{11})/,
]

export function getVideoId(urlOrId: string): string | null {
  const s = urlOrId.trim()
  if (VIDEO_ID.test(s)) return s
  for (const re of VIDEO_URL_PATTERNS) {
    const m = s.match(re)
    if (m?.[1]) return m[1]
  }
  return null
}

export function requireVideoId(urlOrId: string): string {
  const id = getVideoId(urlOrId)
  if (!id) throw new Error(`Invalid YouTube URL or video ID: "${urlOrId}". Pass a youtube.com/watch, youtu.be or shorts URL, or the 11-character video ID.`)
  return id
}

/** Text + structured result. The SDK validates `structuredContent` against the tool's outputSchema. */
export function toolResult<T extends Record<string, unknown>>(output: T) {
  return {
    // Compact: indentation costs the model tokens and adds nothing for it.
    content: [{ type: "text" as const, text: JSON.stringify(output) }],
    structuredContent: output,
  }
}

// Third-party JSON is loosely typed; coerce to the shapes the output schemas promise.
export const str = (v: unknown): string | undefined =>
  v === null || v === undefined || v === "" ? undefined : typeof v === "string" ? v : String(v)

export const num = (v: unknown): number | undefined => {
  if (typeof v === "number" && Number.isFinite(v)) return v
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v)
  return undefined
}

export const rec = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined

export const recs = (v: unknown): Record<string, unknown>[] | undefined =>
  Array.isArray(v) ? v.map(rec).filter((x): x is Record<string, unknown> => !!x) : undefined
