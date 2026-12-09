import assert from "node:assert/strict"
import { before, describe, it } from "node:test"
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { createMcpHandler } from "@modelcontextprotocol/server"

// Offline by default. LIVE=1 also fetches a real transcript from YouTube.
process.env.SERPAPI_KEY = ""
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

  it("explains a missing SERPAPI_KEY", async () => {
    const r = await client.callTool({ name: "getVideoInfo", arguments: { url: "dQw4w9WgXcQ" } })
    assert.equal(r.isError, true)
    assert.match(text(r), /SERPAPI_KEY is not set/)
  })

  it("asks for url or pageToken", async () => {
    const r = await client.callTool({ name: "getComments", arguments: {} })
    assert.equal(r.isError, true)
    assert.match(text(r), /url .*pageToken/)
  })

  it("fetches a real transcript", { skip: !process.env.LIVE }, async () => {
    const r = await client.callTool({ name: "getTranscript", arguments: { url: "https://youtu.be/dQw4w9WgXcQ", includeTimestamps: true } })
    assert.notEqual(r.isError, true, text(r))
    const s = r.structuredContent as { fullText: string; segments?: unknown[]; videoInfo: { title?: string } }
    assert.ok(s.fullText.length > 100)
    assert.ok((s.segments?.length ?? 0) > 10)
  })
})
