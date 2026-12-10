import { readFileSync } from "node:fs"
import { loadSavedKey } from "./keyfile.js"

// Load .env when present (Node >= 20.12). Never print here: stdout is the stdio protocol channel.
try {
  process.loadEnvFile()
} catch {
  /* no .env file */
}

// build/config/index.js and src/config/index.ts both sit two levels below package.json
const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  name: string
  version: string
}

const list = (v: string | undefined) =>
  v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined

/** Positive integer from an env value; anything else ("30s", "abc", "0") falls back with a warning. */
export function positiveInt(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback
  if (/^\d+$/.test(value.trim()) && Number(value) > 0) return Number(value)
  console.error(`Warning: ${name}="${value}" is not a positive integer; using ${fallback}.`)
  return fallback
}

/**
 * The SDK matches Host/Origin by bare hostname, so accept "https://app.example.com:8443" and
 * reduce it to "app.example.com". Extension wildcards such as "moz-extension://*" pass through.
 */
export function hostnames(v: string | undefined): string[] | undefined {
  return list(v)?.map((entry) => {
    if (/^[a-z-]+:\/\/\*$/.test(entry)) return entry
    if (entry.includes("://")) {
      try {
        return new URL(entry).hostname
      } catch {
        return entry
      }
    }
    return entry.startsWith("[") ? entry.replace(/\]:\d+$/, "]") : entry.replace(/:\d+$/, "")
  })
}

export const config = {
  // The environment wins; otherwise the key saved by `youtube-data-mcp setup`.
  serpApiKey: process.env.SERPAPI_KEY?.trim() || loadSavedKey("serpApiKey") || "",
  youtubeApiKey: process.env.YOUTUBE_API_KEY?.trim() || loadSavedKey("youtubeApiKey") || "",
  serpApiBaseUrl: "https://serpapi.com/search.json",
  requestTimeoutMs: positiveInt("REQUEST_TIMEOUT_MS", process.env.REQUEST_TIMEOUT_MS, 30_000),
  // "0" turns the cache off; anything else that is not a positive integer keeps the default.
  cacheTtlMs: process.env.CACHE_TTL_MS?.trim() === "0" ? 0 : positiveInt("CACHE_TTL_MS", process.env.CACHE_TTL_MS, 600_000),
  server: { name: pkg.name, version: pkg.version },
  http: {
    port: positiveInt("PORT", process.env.PORT, 3000),
    // 127.0.0.1 keeps the SDK's Host/Origin (DNS rebinding) protection on.
    // Binding to 0.0.0.0 for a remote deployment: also set ALLOWED_HOSTS.
    host: process.env.HOST || "127.0.0.1",
    allowedHosts: hostnames(process.env.ALLOWED_HOSTS),
    allowedOrigins: hostnames(process.env.ALLOWED_ORIGINS),
  },
} as const

export function validateConfig(): void {
  if (!config.serpApiKey && !config.youtubeApiKey) {
    console.error("Warning: no API key is set (run `npx youtube-data-mcp setup` to save a YouTube Data API or SerpApi key). getVideoInfo, getComments, getCommentReplies and searchYoutube will fail; getTranscript still works.")
  }
}
