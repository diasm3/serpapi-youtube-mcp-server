import { McpServer } from "@modelcontextprotocol/server"
import { config } from "./config/index.js"
import { registerTools } from "./tools/index.js"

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
    },
    {
      instructions:
        "Use getTranscript to read what a video says (no SerpApi key needed). getVideoInfo, getComments, getCommentReplies and searchYoutube call SerpApi and need SERPAPI_KEY. Comments and search are paged: pass the returned token back as pageToken.",
      maxToolInputElements: 1_000,
    }
  )
  registerTools(server)
  return server
}
