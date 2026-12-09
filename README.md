# YouTube Data MCP Server

<!-- mcp-name: io.github.diasm3/youtube-data-mcp -->

An [MCP](https://modelcontextprotocol.io) server for YouTube: transcripts, video info, comments and search.
Transcripts need no API key; the other tools use [SerpApi](https://serpapi.com).

Built on the MCP TypeScript SDK v2 (spec **2026-07-28**). Clients that still speak the 2025 protocol
(2025-06-18, 2025-11-25) are served from the same server, over stdio and Streamable HTTP.

## Tools

| Tool | What it returns | SerpApi key |
|------|-----------------|-------------|
| `getTranscript` | Transcript text (optionally one `[m:ss]` line per ~30 s), in parts for long videos, or one time range | not needed |
| `getVideoInfo` | Title, views, publish date, channel, comment count, comment paging tokens | needed |
| `getComments` | One page of comments (relevance or newest), `nextPageToken`, per-comment `repliesToken` | needed |
| `getCommentReplies` | Replies to one comment | needed |
| `searchYoutube` | Compact video, channel and playlist results with paging | needed |

Every tool is read-only (`readOnlyHint`), declares an `outputSchema`, and returns `structuredContent`
alongside a JSON text block, so clients can use typed results. Bad arguments and upstream failures come
back as `isError` results with a message the model can act on.

Long transcripts come in parts of about `maxChars` (default 20,000): when a result has `nextStartSec`,
call again with `startSec` set to it. `startSec` / `endSec` also read a single section.

Identical calls within `CACHE_TTL_MS` (default 10 minutes) are answered from memory, so repeating a
search or paging through a transcript costs no SerpApi credit and no extra download.

## Prompts

Ready-made workflows. In Claude Code they are slash commands, e.g. `/mcp__youtube-data__summarize-video`.

| Prompt | Arguments | What it does |
|--------|-----------|--------------|
| `summarize-video` | `url`, `language?`, `captionLang?` | Reads the whole transcript; overview, key points with timestamp links |
| `analyze-comments` | `url`, `pages?` (1-10, default 3), `language?` | Themes, sentiment, praise, complaints and requests, with quotes |
| `research-topic` | `topic`, `videos?` (1-8, default 4), `region?`, `language?` | Searches, reads several transcripts, compares what they say |

## Resources

`youtube://transcript/{videoId}/{lang}` — a whole transcript as timestamped text, to attach as context
(e.g. `youtube://transcript/dQw4w9WgXcQ/en`). Language codes autocomplete.

## Quick start

Requires Node.js 20.12+.

### 1. Set up a SerpApi key (one time)

```bash
npx youtube-data-mcp setup
```

The wizard opens the SerpApi key page, takes the key without showing it, checks it (SerpApi's free
Account API — no search credit) and shows your plan and searches left. It saves the key to
`~/.config/youtube-data-mcp/config.json` (`%APPDATA%` on Windows) readable by you only, and offers to add
the server to Claude Code. Client configs then need no key.

`npx youtube-data-mcp status` shows where the key comes from, whether it works and how many searches are left.
Skip this step if you only need transcripts.

### 2. Add the server to your client

Claude Code (the wizard can do this for you):

```bash
claude mcp add youtube-data -s user -- npx -y youtube-data-mcp@latest
```

Claude Desktop / Cursor / other MCP hosts:

```json
{
  "mcpServers": {
    "youtube-data": {
      "command": "npx",
      "args": ["-y", "youtube-data-mcp@latest"]
    }
  }
}
```

A `SERPAPI_KEY` environment variable still works and takes priority over the saved key
(`"env": { "SERPAPI_KEY": "your_key" }`, or `claude mcp add ... -e SERPAPI_KEY=your_key`).
In scripts, pipe the key in: `printf %s "$KEY" | npx youtube-data-mcp setup`.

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
| `CACHE_TTL_MS` | `600000` | How long SerpApi results and transcripts are reused, in milliseconds; `0` turns the cache off (stdio too) |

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
├── index.ts          # Entry: serveStdio (default), createMcpHandler + Express (--http), or a CLI command
├── setup/            # `setup` / `status` commands: SerpApi key wizard and check
├── server.ts         # McpServer factory
├── icons.ts          # Inline SVG icon for the server, tools, prompts and resource
├── tools/            # registerTool definitions (input/output schemas, annotations)
├── prompts/          # registerPrompt workflows (summarize, comments, research)
├── resources/        # youtube://transcript/{videoId}/{lang} resource template
├── services/
│   ├── serpapi.ts    # SerpApi calls
│   └── youtube.ts    # Transcript extraction (youtube-caption-extractor)
├── types/            # Zod output schemas → TypeScript types
└── utils/            # helpers, TTL cache
test/                 # node:test + @modelcontextprotocol/client
server.json           # MCP Registry metadata
```

## What's new in v3.2

- `getTranscript` returns `text` in parts (`maxChars`, `nextStartSec`) and reads time ranges (`startSec`, `endSec`).
  Timestamped mode is one `[m:ss]` line per ~30 s instead of per-caption objects: a 26-minute video drops from
  96 KB to 30 KB, served as two parts.
  Breaking: `fullText` and `segments` are replaced by `text`, `startSec`, `endSec`, `totalSec`, `nextStartSec`.
- Prompts: `summarize-video`, `analyze-comments`, `research-topic`
- Resource template `youtube://transcript/{videoId}/{lang}`
- In-memory cache for SerpApi results and transcripts (`CACHE_TTL_MS`)
- `npx youtube-data-mcp setup`: key wizard (validated for free, saved for your user only, optional Claude Code
  registration); `status` checks the key and searches left. `SERPAPI_KEY` still takes priority.
- Icons for the server, tools, prompts and resource; cache hints on list results (spec 2026-07-28)

## What's new in v3.1

- `searchYoutube` returns compact `videos`, `channels`, `playlists` and `nextPageToken` (about 75% smaller);
  all tool text output is compact JSON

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
- **SerpApi errors**: run `npx youtube-data-mcp status` to check the key and searches left. The error text from SerpApi is passed through.
- **HTTP 403**: the request's `Host` or `Origin` isn't allowed — set `ALLOWED_HOSTS` / `ALLOWED_ORIGINS`.

## License

MIT
