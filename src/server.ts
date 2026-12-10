import { McpServer } from "@modelcontextprotocol/server"
import { config } from "./config/index.js"
import { ICONS } from "./icons.js"
import { registerPrompts } from "./prompts/index.js"
import { registerResources } from "./resources/index.js"
import { registerTools } from "./tools/index.js"

// Tool, prompt and template lists only change with a new version: let clients reuse them.
const STATIC_LIST = { ttlMs: 3_600_000, cacheScope: "public" } as const

/**
 * Server factory. SDK v2 entry points (serveStdio, createMcpHandler) call it for each
 * connection / HTTP request, so keep it cheap and free of shared state.
 */
export function createServer(): McpServer {
  const server = new McpServer(
    {
      name: config.server.name,
      title: "YouTube Data",
      version: config.server.version,
      description: "YouTube transcripts, video info, comments and search",
      websiteUrl: "https://github.com/diasm3/serpapi-youtube-mcp-server",
      icons: ICONS,
    },
    {
      instructions:
        "Use getTranscript to read what a video says (no API key needed); long transcripts come in parts, so follow nextStartSec. getVideoInfo, getComments, getCommentReplies and searchYoutube need YOUTUBE_API_KEY (YouTube Data API, free daily quota) or SERPAPI_KEY. Comments and search are paged: pass the returned token back as pageToken, unchanged. Identical calls within a few minutes are served from a cache and cost no quota or credit.",
      maxToolInputElements: 1_000,
      cacheHints: { "tools/list": STATIC_LIST, "prompts/list": STATIC_LIST, "resources/templates/list": STATIC_LIST },
    }
  )
  registerTools(server)
  registerPrompts(server)
  registerResources(server)
  return server
}
