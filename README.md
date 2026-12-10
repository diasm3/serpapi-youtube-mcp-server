# YouTube Data MCP Server

<!-- mcp-name: io.github.diasm3/youtube-data-mcp -->

[![npm](https://img.shields.io/npm/v/youtube-data-mcp)](https://www.npmjs.com/package/youtube-data-mcp)
[![downloads](https://img.shields.io/npm/dm/youtube-data-mcp)](https://www.npmjs.com/package/youtube-data-mcp)
[![license](https://img.shields.io/npm/l/youtube-data-mcp)](LICENSE)

Give your AI assistant YouTube: **transcripts with no API key**, and video info, comments, comment replies
and search once you add a free [YouTube Data API](https://developers.google.com/youtube/v3) key or a
[SerpApi](https://serpapi.com) key.

- **Works right after install.** `getTranscript` needs no key and no account.
- **Long videos fit.** Transcripts come in parts and by time range, so a 3-hour video does not flood the context.
- **Free official API or SerpApi.** Use either key, or both: the Data API goes first and SerpApi takes over when the daily quota runs out.
- **Comments in depth.** Top or newest comments, paging, and the replies under each comment.
- **Ready-made workflows.** Prompts that summarize a video, analyze its comments, or research a topic across videos.
- **Current MCP.** TypeScript SDK v2 (spec 2026-07-28) with typed results; 2025-era clients work too. stdio and Streamable HTTP.

## Quick start

Requires Node.js 20.12+.

### 1. Add the server to your client

Claude Code:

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

That is enough for transcripts. Try:

> Summarize https://www.youtube.com/watch?v=dQw4w9WgXcQ with timestamps.

> What does this video say between 10:00 and 15:00?

### 2. Add an API key for video info, comments and search (optional)

```bash
npx youtube-data-mcp setup
```

The wizard asks which API to use, shows where to get the key, takes it without showing it, checks it and
saves it to `~/.config/youtube-data-mcp/config.json` (`%APPDATA%` on Windows) readable by you only. It then
offers to add the server to Claude Code. Client configs need no key after that.

| | YouTube Data API | SerpApi |
|---|---|---|
| Cost | Free: 10,000 units a day (search 100 units, everything else 1) | Free plan with a small monthly allowance, then paid |
| Needs | Google account and a Google Cloud project | SerpApi account |
| Comments per page | up to 100 | about 20 |
| Search | views, length, ISO publish date | also `sp` filters, chapters, badges |
| Environment variable | `YOUTUBE_API_KEY` | `SERPAPI_KEY` |

**YouTube Data API key** (`npx youtube-data-mcp setup youtube`):

1. Enable **YouTube Data API v3** for a Google Cloud project:
   <https://console.cloud.google.com/apis/library/youtube.googleapis.com>
2. Create a key at <https://console.cloud.google.com/apis/credentials> (Create credentials → API key).
   Restricting the key to YouTube Data API v3 is a good idea.
3. Paste it into the wizard. The check costs 1 quota unit.

**SerpApi key** (`npx youtube-data-mcp setup serpapi`): copy it from <https://serpapi.com/manage-api-key>.
The check uses SerpApi's free Account API (no search credit) and shows your plan and searches left.

Run `setup` once for each to save both. With both keys, calls go to the Data API first; SerpApi answers
when the Data API quota is used up, and searches that pass an `sp` filter. A page token always goes back
to the API that issued it.

`npx youtube-data-mcp status` shows which keys are set, where each comes from and whether it works.

Environment variables still work and take priority over saved keys
(`"env": { "YOUTUBE_API_KEY": "your_key" }`, or `claude mcp add ... -e SERPAPI_KEY=your_key`).
In scripts, pipe the key in: `printf %s "$KEY" | npx youtube-data-mcp setup youtube`.

With a key you can also ask:

> What are people complaining about in the comments of this video?

> Find recent videos about MCP servers and compare what they recommend.

## Tools

| Tool | What it returns | API key |
|------|-----------------|---------|
| `getTranscript` | Transcript text (optionally one `[m:ss]` line per ~30 s), in parts for long videos, or one time range | not needed |
| `getVideoInfo` | Title, views, publish date, channel, comment count | needed |
| `getComments` | One page of comments (relevance or newest), `nextPageToken`, per-comment `repliesToken` | needed |
| `getCommentReplies` | Replies to one comment | needed |
| `searchYoutube` | Compact video, channel and playlist results with paging; country and language options (`sp` filters with SerpApi) | needed |

Video URLs can be `watch`, `youtu.be`, `shorts`, `embed` or `live` links, or the 11-character video ID.

Every tool is read-only (`readOnlyHint`), declares an `outputSchema`, and returns `structuredContent`
alongside a JSON text block, so clients can use typed results. Bad arguments and upstream failures come
back as `isError` results with a message the model can act on.

Long transcripts come in parts of about `maxChars` (default 20,000): when a result has `nextStartSec`,
call again with `startSec` set to it. `startSec` / `endSec` also read a single section.

Identical calls within `CACHE_TTL_MS` (default 10 minutes) are answered from memory, so repeating a
search or paging through a transcript costs no quota, no SerpApi credit and no extra download.

## Prompts

Ready-made workflows. In Claude Code they are slash commands, e.g. `/mcp__youtube-data__summarize-video`.

| Prompt | Arguments | What it does |
|--------|-----------|--------------|
| `summarize-video` | `url`, `language?`, `captionLang?` | Reads the whole transcript; overview, key points with timestamp links |
| `analyze-comments` | `url`, `pages?` (1-10, default 3), `language?` | Themes, sentiment, praise, complaints and requests, with quotes |
| `research-topic` | `topic`, `videos?` (1-8, default 4), `region?`, `language?` | Searches, reads several transcripts, compares what they say |

`summarize-video` needs no key; the other two need a YouTube Data API or SerpApi key.

## Resources

`youtube://transcript/{videoId}/{lang}` — a whole transcript as timestamped text, to attach as context
(e.g. `youtube://transcript/dQw4w9WgXcQ/en`). Language codes autocomplete.

## Streamable HTTP

```bash
YOUTUBE_API_KEY=your_key npx -y youtube-data-mcp --http      # or MCP_TRANSPORT=http
```

- `POST /mcp` — MCP endpoint (stateless: a fresh server per request)
- `GET /health` — health check

| Variable | Default | |
|----------|---------|---|
| `PORT` | `3000` | |
| `HOST` | `127.0.0.1` | Localhost binds get Host/Origin validation (DNS rebinding protection) automatically |
| `ALLOWED_HOSTS` | — | Comma-separated hostnames to accept when binding to `0.0.0.0` (set this for remote deployments) |
| `ALLOWED_ORIGINS` | — | Comma-separated hostnames of browser origins to accept (`app.example.com`; a full `https://app.example.com` is reduced to its hostname) |
| `REQUEST_TIMEOUT_MS` | `30000` | Deadline for one tool call's requests to YouTube, the Data API or SerpApi (positive integer, milliseconds) |
| `CACHE_TTL_MS` | `600000` | How long API results and transcripts are reused, in milliseconds; `0` turns the cache off (stdio too) |

The server does not authenticate callers. Put it behind your own auth or a private network before
exposing it, since every call spends your API quota.

## Development

```bash
git clone https://github.com/diasm3/serpapi-youtube-mcp-server.git
cd serpapi-youtube-mcp-server
npm install          # also builds
npm test             # in-process client tests (offline); LIVE=1 npm test also fetches a real transcript
npm run inspect      # MCP Inspector against build/index.js
```

A `.env` file in the working directory is loaded automatically (`YOUTUBE_API_KEY=...`, `SERPAPI_KEY=...`).

```
src/
├── index.ts          # Entry: serveStdio (default), createMcpHandler + Express (--http), or a CLI command
├── setup/            # `setup` / `status` commands: API key wizard and check
├── server.ts         # McpServer factory
├── icons.ts          # Inline SVG icon for the server, tools, prompts and resource
├── tools/            # registerTool definitions (input/output schemas, annotations)
├── prompts/          # registerPrompt workflows (summarize, comments, research)
├── resources/        # youtube://transcript/{videoId}/{lang} resource template
├── services/
│   ├── data.ts       # Picks the YouTube Data API or SerpApi for each call
│   ├── ytapi.ts      # YouTube Data API v3 calls
│   ├── serpapi.ts    # SerpApi calls
│   └── youtube.ts    # Transcript extraction (youtube-caption-extractor)
├── types/            # Zod output schemas → TypeScript types
└── utils/            # helpers, TTL cache
test/                 # node:test + @modelcontextprotocol/client
server.json           # MCP Registry metadata
```

## What's new in v3.3

- YouTube Data API v3 as a second provider for `getVideoInfo`, `getComments`, `getCommentReplies` and
  `searchYoutube`: set `YOUTUBE_API_KEY` or run `npx youtube-data-mcp setup youtube`. Free daily quota, no SerpApi
  account needed.
- With both keys the Data API goes first; SerpApi takes over when the quota is used up, and for `sp` filters.
- `setup` asks which API to use (or takes `youtube` / `serpapi`); `status` reports both keys.
- With the Data API, `getComments` returns up to `limit` comments a page (max 100) and dates are ISO timestamps.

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
- **API key errors**: run `npx youtube-data-mcp status` to check each key. The error text from the API is passed through.
- **"YouTube Data API v3 is not enabled"**: enable it for the key's Google Cloud project (link in step 1 above) and wait a minute.
- **"quota is used up"**: the Data API allows 10,000 units a day and a search costs 100. It resets at midnight Pacific time; add a SerpApi key to keep going.
- **HTTP 403**: the request's `Host` or `Origin` isn't allowed — set `ALLOWED_HOSTS` / `ALLOWED_ORIGINS`.

## License

MIT
