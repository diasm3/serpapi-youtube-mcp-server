import { type McpServer, ResourceTemplate } from "@modelcontextprotocol/server"
import { ICONS } from "../icons.js"
import * as youtube from "../services/youtube.js"
import { requireVideoId } from "../utils/helpers.js"

const LANGS = ["en", "ko", "ja", "zh", "es", "fr", "de", "pt", "ru", "hi", "id", "vi", "th", "it", "ar"]

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ""

/** Whole transcripts a user can attach as context, e.g. youtube://transcript/dQw4w9WgXcQ/en */
export function registerResources(server: McpServer): void {
  server.registerResource(
    "transcript",
    new ResourceTemplate("youtube://transcript/{videoId}/{lang}", {
      list: undefined,
      complete: { lang: (value) => LANGS.filter((l) => l.startsWith(value.toLowerCase())) },
    }),
    {
      title: "YouTube transcript",
      description: "The whole transcript of a video as timestamped text, one \"[m:ss] ...\" line per ~30 s. videoId is the 11-character ID; lang a caption language code (en, ko, ja, ...).",
      mimeType: "text/plain",
      icons: ICONS,
      // A video's captions rarely change; anyone may cache the public text for an hour.
      cacheHint: { ttlMs: 3_600_000, cacheScope: "public" },
    },
    async (uri, variables, ctx) => {
      const videoId = requireVideoId(decodeURIComponent(one(variables.videoId)))
      const lang = decodeURIComponent(one(variables.lang)) || "en"
      const { meta, captions } = await youtube.fetchCaptions(videoId, lang, ctx.mcpReq.signal)
      const { text } = youtube.sliceTranscript(captions, { timestamps: true, maxChars: Number.POSITIVE_INFINITY })
      const header = [meta.title, meta.channelName].filter(Boolean).join(" — ")
      return { contents: [{ uri: uri.href, mimeType: "text/plain", text: header ? `${header}\n\n${text}` : text }] }
    }
  )
}
