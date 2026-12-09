# YouTube Data MCP Server

<!-- mcp-name: io.github.diasm3/youtube-data-mcp -->

An [MCP](https://modelcontextprotocol.io) server for YouTube: transcripts, video info, comments and search.
Transcripts need no API key; the other tools use [SerpApi](https://serpapi.com).

Built on the MCP TypeScript SDK v2 (spec **2026-07-28**). Clients that still speak the 2025 protocol
(2025-06-18, 2025-11-25) are served from the same server, over stdio and Streamable HTTP.

## Tools

| Tool | What it returns | SerpApi key |
|------|-----------------|-------------|
| `getTranscript` | Full transcript text, optional timestamped segments, basic video info | not needed |
| `getVideoInfo` | Title, views, publish date, channel, comment count, comment paging tokens | needed |
| `getComments` | One page of comments (relevance or newest), `nextPageToken`, per-comment `repliesToken` | needed |
| `getCommentReplies` | Replies to one comment | needed |
| `searchYoutube` | Video, channel and playlist results with paging | needed |

Every tool is read-only (`readOnlyHint`), declares an `outputSchema`, and returns `structuredContent`
alongside a JSON text block, so clients can use typed results. Bad arguments and upstream failures come
back as `isError` results with a message the model can act on.

## Quick start

Requires Node.js 20.12+.

### Claude Code

```bash
claude mcp add youtube-data -e SERPAPI_KEY=your_key -- npx -y youtube-data-mcp
```

### Claude Desktop / Cursor / other MCP hosts

```json
{
  "mcpServers": {
    "youtube-data": {
      "command": "npx",
      "args": ["-y", "youtube-data-mcp"],
      "env": { "SERPAPI_KEY": "your_key" }
    }
  }
}
```

Leave `SERPAPI_KEY` out if you only need transcripts.

## Streamable HTTP

```bash
SERPAPI_KEY=your_key npx -y youtube-data-mcp --http      # or MCP_TRANSPORT=http
```

- `POST /mcp` — MCP endpoint (stateless: a fresh server per request)
- `GET /health` — health check

| Variable | Default | |
|----------|---------|---|
| `PORT` | `3000` | |
| `HOST` | `127.0.0.1` | Localhost binds get Host/Origin validation (DNS rebinding protection) automatically |
| `ALLOWED_HOSTS` | — | Comma-separated hostnames to accept when binding to `0.0.0.0` (set this for remote deployments) |
| `ALLOWED_ORIGINS` | — | Comma-separated hostnames of browser origins to accept (`app.example.com`; a full `https://app.example.com` is reduced to its hostname) |
| `REQUEST_TIMEOUT_MS` | `30000` | Deadline for one tool call's requests to YouTube / SerpApi (positive integer, milliseconds) |

The server does not authenticate callers. Put it behind your own auth or a private network before
exposing it, since every call spends your SerpApi quota.

## Development

```bash
git clone https://github.com/diasm3/serpapi-youtube-mcp-server.git
cd serpapi-youtube-mcp-server
npm install          # also builds
npm test             # in-process client tests (offline); LIVE=1 npm test also fetches a real transcript
npm run inspect      # MCP Inspector against build/index.js
```

A `.env` file in the working directory is loaded automatically (`SERPAPI_KEY=...`).

```
src/
├── index.ts          # Entry: serveStdio (default) or createMcpHandler + Express (--http)
├── server.ts         # McpServer factory
├── tools/            # registerTool definitions (input/output schemas, annotations)
├── services/
│   ├── serpapi.ts    # SerpApi calls
│   └── youtube.ts    # Transcript extraction (youtube-caption-extractor)
├── types/            # Zod output schemas → TypeScript types
└── utils/
test/                 # node:test + @modelcontextprotocol/client
server.json           # MCP Registry metadata
```

## What's new in v3.0

- MCP TypeScript SDK v2 (`@modelcontextprotocol/server`), spec 2026-07-28, still compatible with 2025-era clients
- `serveStdio` / `createMcpHandler` entry points; Express app with DNS rebinding protection by default
- `registerTool` with `title`, read-only annotations and `outputSchema` for every tool; Zod 4
- Cancellation and timeouts for upstream calls; clearer error messages; SerpApi errors surfaced
- `youtube.com/live/` and `m.youtube.com` URLs; `.env` loaded without dotenv
- Listed for the official MCP Registry (`server.json`, `mcpName`)
- Breaking: Node.js 20.12+; HTTP mode binds `127.0.0.1` by default (set `HOST`/`ALLOWED_HOSTS` to expose it)

## Troubleshooting

- **No transcript**: the video may have no captions in that language — try `lang` `en`, `ko`, `ja`, …
  Datacenter IPs are sometimes blocked by YouTube; run locally or behind a residential connection.
- **SerpApi errors**: check the key and your quota at serpapi.com. The error text from SerpApi is passed through.
- **HTTP 403**: the request's `Host` or `Origin` isn't allowed — set `ALLOWED_HOSTS` / `ALLOWED_ORIGINS`.

## License

MIT
