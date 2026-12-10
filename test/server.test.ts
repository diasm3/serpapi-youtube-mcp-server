import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { before, describe, it } from "node:test"
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { createMcpHandler } from "@modelcontextprotocol/server"

// Offline by default. LIVE=1 also fetches a real transcript from YouTube.
process.env.SERPAPI_KEY = ""
process.env.YOUTUBE_API_KEY = ""
process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "ytmcp-")) // ignore a key saved by `setup` on this machine
const { createServer } = await import("../src/server.js")
const { getVideoId } = await import("../src/utils/helpers.js")

const text = (r: { content?: unknown }) => ((r.content as Array<{ text?: string }>)?.[0]?.text ?? "")

describe("youtube-data-mcp", () => {
  let client: Client
  before(async () => {
    const handler = createMcpHandler(createServer)
    client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } })
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://test.local/mcp"), {
        fetch: (url, init) => handler.fetch(new Request(url, init)),
      })
    )
  })

  it("parses video ids", () => {
    for (const u of [
      "dQw4w9WgXcQ",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10",
      "https://www.youtube.com/watch?list=PL1&v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ?si=x",
      "https://youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube.com/live/dQw4w9WgXcQ",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
    ]) assert.equal(getVideoId(u), "dQw4w9WgXcQ", u)
    assert.equal(getVideoId("https://example.com/watch?v=short"), null)
  })

  it("lists 5 read-only tools with input and output schemas", async () => {
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map((t) => t.name).sort(), ["getCommentReplies", "getComments", "getTranscript", "getVideoInfo", "searchYoutube"])
    for (const t of tools) {
      assert.equal(t.annotations?.readOnlyHint, true, t.name)
      assert.ok(t.title, `${t.name} title`)
      assert.equal(t.outputSchema?.type, "object", `${t.name} outputSchema`)
      assert.ok(Object.values(t.inputSchema.properties ?? {}).every((p) => (p as { description?: string }).description), `${t.name} described`)
    }
  })

  it("lists prompts and the transcript resource template, with icons", async () => {
    const { prompts } = await client.listPrompts()
    assert.deepEqual(prompts.map((p) => p.name).sort(), ["analyze-comments", "research-topic", "summarize-video"])
    const p = await client.getPrompt({ name: "analyze-comments", arguments: { url: "https://youtu.be/dQw4w9WgXcQ", pages: "50" } })
    const body = (p.messages[0].content as { text: string }).text
    assert.match(body, /youtu\.be\/dQw4w9WgXcQ/)
    assert.match(body, /10 pages/) // clamped
    const { resourceTemplates } = await client.listResourceTemplates()
    assert.equal(resourceTemplates[0]?.uriTemplate, "youtube://transcript/{videoId}/{lang}")
    const { tools } = await client.listTools()
    assert.ok(tools.every((t) => t.icons?.[0]?.src.startsWith("data:image/svg+xml")))
    assert.ok(client.getServerVersion()?.icons?.length)
  })

  it("rejects an empty transcript range", async () => {
    const r = await client.callTool({ name: "getTranscript", arguments: { url: "dQw4w9WgXcQ", startSec: 60, endSec: 30 } })
    assert.equal(r.isError, true)
    assert.match(text(r), /endSec must be greater/)
  })

  it("rejects an invalid URL as a tool error", async () => {
    const r = await client.callTool({ name: "getTranscript", arguments: { url: "not a video" } })
    assert.equal(r.isError, true)
    assert.match(text(r), /Invalid YouTube URL/)
  })

  it("validates arguments before the handler runs", async () => {
    const r = await client.callTool({ name: "searchYoutube", arguments: { query: "x", limit: 500 } })
    assert.equal(r.isError, true)
    assert.match(text(r), /limit/)
  })

  it("explains a missing API key", async () => {
    const r = await client.callTool({ name: "getVideoInfo", arguments: { url: "dQw4w9WgXcQ" } })
    assert.equal(r.isError, true)
    assert.match(text(r), /No API key is set.*YOUTUBE_API_KEY or SERPAPI_KEY/)
  })

  it("asks for url or pageToken", async () => {
    const r = await client.callTool({ name: "getComments", arguments: {} })
    assert.equal(r.isError, true)
    assert.match(text(r), /url .*pageToken/)
  })

  it("fetches a real transcript", { skip: !process.env.LIVE }, async () => {
    const r = await client.callTool({ name: "getTranscript", arguments: { url: "https://youtu.be/dQw4w9WgXcQ", includeTimestamps: true } })
    assert.notEqual(r.isError, true, text(r))
    const s = r.structuredContent as { text: string; totalSec: number; videoInfo: { title?: string } }
    assert.ok(s.text.length > 100)
    assert.match(s.text, /^\[0:\d\d\] /)
    assert.ok(s.totalSec > 60)
  })
})
