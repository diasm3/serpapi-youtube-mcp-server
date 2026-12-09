import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtempSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createServer } from "node:net"
import { afterEach, describe, it } from "node:test"

// SerpApi calls are mocked: no network, no real key.
process.env.SERPAPI_KEY = "test-key"
// Never read or write the real saved key from tests.
process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "ytmcp-"))
process.env.CACHE_TTL_MS = "0" // each test mocks its own SerpApi answer
const { hostnames, positiveInt } = await import("../src/config/index.js")
const serpapi = await import("../src/services/serpapi.js")
const { clock, parseWatchPage, realTitle, sliceTranscript, toCaptions } = await import("../src/services/youtube.js")
const { TtlCache } = await import("../src/utils/cache.js")
const { keyFilePath, loadSavedKey, saveKey } = await import("../src/config/keyfile.js")
const { checkKey } = await import("../src/setup/index.js")

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})
function mockFetch(status: number, body: unknown): URL[] {
  const calls: URL[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(new URL(String(input)))
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
  return calls
}

describe("config", () => {
  it("rejects bad numbers instead of mis-parsing them", () => {
    assert.equal(positiveInt("X", undefined, 30000), 30000)
    assert.equal(positiveInt("X", "1500", 30000), 1500)
    for (const bad of ["30s", "abc", "0", "-5", "1.5"]) assert.equal(positiveInt("X", bad, 30000), 30000, bad)
  })
  it("reduces origins to hostnames", () => {
    assert.deepEqual(hostnames("https://app.example.com, api.example.com:8443 ,localhost,[::1]:3000,moz-extension://*"), [
      "app.example.com",
      "api.example.com",
      "localhost",
      "[::1]",
      "moz-extension://*",
    ])
    assert.equal(hostnames(undefined), undefined)
  })
})

describe("serpapi", () => {
  it("returns an empty result when SerpApi says there are no results", async () => {
    mockFetch(200, { error: "YouTube hasn't returned any results for this query." })
    const r = await serpapi.searchYouTube("zzzz", 10, {})
    assert.deepEqual(r, { videos: [], channels: undefined, playlists: undefined, nextPageToken: undefined })
  })
  it("trims search results to the fields a model needs", async () => {
    const thumb = { static: "https://i.ytimg.com/a.jpg", rich: "https://i.ytimg.com/a.webp" }
    mockFetch(200, {
      search_metadata: { id: "x", json_endpoint: "https://serpapi.com/searches/x.json", total_time_taken: 3.1 },
      search_parameters: { engine: "youtube", search_query: "mcp" },
      ads_results: [{ position_on_page: 1, title: "Ad" }],
      video_results: [
        {
          position_on_page: 2,
          title: "What is MCP?",
          link: "https://www.youtube.com/watch?v=eur8dUO9mvE",
          serpapi_link: "https://serpapi.com/search.json?engine=youtube_video&v=eur8dUO9mvE",
          video_id: "eur8dUO9mvE",
          channel: { name: "IBM Technology", channel_id: "UC1", link: "https://www.youtube.com/@IBMTechnology", verified: true, thumbnail: "t" },
          published_date: "1 year ago",
          views: 856137,
          length: "3:46",
          description: "Dive into MCP",
          extensions: ["CC", 4],
          thumbnail: thumb,
          chapters: [
            { title: "Intro", thumbnail: "t", time_start: 0 },
            { title: "No start", thumbnail: "t" },
          ],
        },
        { position_on_page: 5, title: "Live now", video_id: "abcdefghijk", views: "12", extensions: [], chapters: [] },
        { position_on_page: 6, title: "No id" },
        { position_on_page: 7, title: "Over the limit", video_id: "zzzzzzzzzzz" },
      ],
      channel_results: [
        { title: "IBM Technology", channel_id: "UC1", link: "https://www.youtube.com/@IBMTechnology", handle: "@IBMTechnology", subscribers: 1870000, verified: true, thumbnail: "t" },
      ],
      playlist_results: [
        { title: "MCP course", link: "https://www.youtube.com/playlist?list=PL1", channel: { name: "CampusX" }, video_count: 8, videos: [{ title: "Ep 1" }], thumbnail: "t" },
      ],
      shorts_results: [{ position_on_page: 9, shorts: [] }],
      pagination: { current: "https://www.youtube.com/results?search_query=mcp", next: "https://www.youtube.com/results?sp=NEXT", next_page_token: "NEXT" },
    })
    const r = await serpapi.searchYouTube("mcp", 2, {})
    assert.deepEqual(JSON.parse(JSON.stringify(r)), {
      videos: [
        {
          videoId: "eur8dUO9mvE",
          title: "What is MCP?",
          url: "https://www.youtube.com/watch?v=eur8dUO9mvE",
          channelName: "IBM Technology",
          published: "1 year ago",
          views: 856137,
          length: "3:46",
          description: "Dive into MCP",
          badges: ["CC", "4"],
          chapters: [{ title: "Intro", start: 0 }],
        },
        { videoId: "abcdefghijk", title: "Live now", url: "https://www.youtube.com/watch?v=abcdefghijk", views: 12 },
      ],
      channels: [
        { name: "IBM Technology", channelId: "UC1", handle: "@IBMTechnology", url: "https://www.youtube.com/@IBMTechnology", subscribers: 1870000 },
      ],
      playlists: [{ title: "MCP course", url: "https://www.youtube.com/playlist?list=PL1", channelName: "CampusX", videoCount: 8 }],
      nextPageToken: "NEXT",
    })
  })
  it("still throws real errors, without the key", async () => {
    mockFetch(401, { error: "Invalid API key." })
    await assert.rejects(serpapi.searchYouTube("x", 10, {}), (e: Error) => /SerpApi error \(401\): Invalid API key/.test(e.message) && !e.message.includes("test-key"))
    mockFetch(200, { error: "Missing query `search_query` parameter." })
    await assert.rejects(serpapi.searchYouTube("x", 10, {}), /SerpApi error \(200\)/)
  })
  it("keeps the sp filter when pageToken is empty, and lets a real token replace it", async () => {
    let calls = mockFetch(200, { video_results: [] })
    await serpapi.searchYouTube("x", 10, { sp: "FILTER", pageToken: "" })
    assert.equal(calls[0].searchParams.get("sp"), "FILTER")
    calls = mockFetch(200, { video_results: [] })
    await serpapi.searchYouTube("x", 10, { sp: "FILTER", pageToken: "NEXT" })
    assert.equal(calls[0].searchParams.get("sp"), "NEXT")
  })
  it("normalizes loosely typed comment fields", async () => {
    mockFetch(200, {
      video_id: "dQw4w9WgXcQ",
      comments: [{ comment_id: "c1", channel: { name: "A" }, content: "hi", published_date: "1 day ago", extracted_vote_count: "12", replies_count: null }],
      comments_next_page_token: "N",
    })
    const r = await serpapi.getComments(undefined, 100, "relevance", "TOKEN")
    assert.deepEqual(r.comments[0], { commentId: "c1", author: "A", text: "hi", time: "1 day ago", likes: 12, replies: 0, repliesToken: undefined })
    assert.equal(r.nextPageToken, "N")
  })
})

describe("setup", () => {
  it("saves the key for the current user only and reads it back", () => {
    assert.equal(loadSavedKey(), undefined)
    const file = saveKey("  abc123  ")
    assert.equal(file, keyFilePath())
    assert.ok(file.startsWith(process.env.XDG_CONFIG_HOME!))
    assert.equal(loadSavedKey(), "abc123")
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600)
    writeFileSync(file, "not json")
    assert.equal(loadSavedKey(), undefined)
  })
  it("checks a key with the Account API without leaking it", async () => {
    let calls = mockFetch(200, { plan_name: "Free Plan", total_searches_left: 97, account_email: "x@example.com" })
    assert.deepEqual(await checkKey("k1"), { ok: true, plan: "Free Plan", searchesLeft: 97 })
    assert.equal(calls[0].pathname, "/account.json")
    calls = mockFetch(401, { error: "Invalid API key. Your API key should be here: https://serpapi.com/manage-api-key" })
    const bad = await checkKey("secret-key")
    assert.equal(bad.ok, false)
    assert.ok(!bad.ok && /Invalid API key/.test(bad.message) && !bad.message.includes("secret-key"))
    globalThis.fetch = (async () => {
      throw new Error("offline")
    }) as typeof fetch
    const down = await checkKey("secret-key")
    assert.ok(!down.ok && /Could not reach SerpApi \(offline\)/.test(down.message))
  })
  it("status and non-interactive setup fail clearly without a key", async () => {
    const run = (args: string[], input = "") =>
      new Promise<{ code: number | null; out: string }>((ok) => {
        const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts", ...args], {
          env: { ...process.env, SERPAPI_KEY: "", XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), "ytmcp-")) },
          stdio: ["pipe", "pipe", "pipe"],
        })
        let out = ""
        child.stdout.on("data", (d) => (out += d))
        child.stderr.on("data", (d) => (out += d))
        child.stdin.end(input)
        child.on("exit", (code) => ok({ code, out }))
      })
    const status = await run(["status"])
    assert.equal(status.code, 1)
    assert.match(status.out, /No SerpApi key/)
    const setup = await run(["setup"])
    assert.equal(setup.code, 1)
    assert.match(setup.out, /No key on stdin/)
    const help = await run(["--help"])
    assert.equal(help.code, 0)
    assert.match(help.out, /setup +Save and check a SerpApi key/)
  })
})

describe("cache", () => {
  it("expires entries and evicts the least recently used", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 0 })
    const c = new TtlCache<number>(1000, 2)
    c.set("a", 1)
    c.set("b", 2)
    assert.equal(c.get("a"), 1) // a is now the most recent
    c.set("c", 3) // evicts b
    assert.equal(c.get("b"), undefined)
    t.mock.timers.tick(1000)
    assert.equal(c.get("a"), undefined)
  })
  it("does not cache failures, and a zero TTL caches nothing", async () => {
    const c = new TtlCache<number>(1000, 10)
    await assert.rejects(c.getOrLoad("k", () => Promise.reject(new Error("boom"))))
    assert.equal(await c.getOrLoad("k", async () => 7), 7)
    assert.equal(await c.getOrLoad("k", async () => 8), 7)
    const off = new TtlCache<number>(0, 10)
    off.set("k", 1)
    assert.equal(off.get("k"), undefined)
  })
})

describe("transcript", () => {
  // 0-100 s, one caption every 10 s
  const captions = toCaptions(Array.from({ length: 11 }, (_, i) => ({ start: String(i * 10), dur: "9.5", text: ` word${i}\n ` })))

  it("formats clock times", () => {
    assert.equal(clock(65.9), "1:05")
    assert.equal(clock(3725), "1:02:05")
  })
  it("returns plain text, or one timestamped line per ~30 s", () => {
    const plain = sliceTranscript(captions, { timestamps: false, maxChars: 10_000 })
    assert.equal(plain.text, "word0 word1 word2 word3 word4 word5 word6 word7 word8 word9 word10")
    assert.deepEqual([plain.startSec, plain.endSec, plain.nextStartSec], [0, 110, undefined])
    const lines = sliceTranscript(captions, { timestamps: true, maxChars: 10_000 }).text.split("\n")
    assert.deepEqual(lines, ["[0:00] word0 word1 word2", "[0:30] word3 word4 word5", "[1:00] word6 word7 word8", "[1:30] word9 word10"])
  })
  it("reads a time range", () => {
    const r = sliceTranscript(captions, { timestamps: false, startSec: 20, endSec: 50, maxChars: 10_000 })
    assert.equal(r.text, "word2 word3 word4")
    assert.deepEqual([r.startSec, r.endSec], [20, 50])
    assert.throws(() => sliceTranscript(captions, { timestamps: false, startSec: 500, maxChars: 10_000 }), /runs from 0 to 110 s \(1:50\)/)
  })
  it("pages through the whole transcript without gaps or repeats", () => {
    for (const timestamps of [false, true]) {
      const parts: string[] = []
      let startSec: number | undefined
      do {
        const r = sliceTranscript(captions, { timestamps, startSec, maxChars: 25 })
        parts.push(r.text)
        startSec = r.nextStartSec
      } while (startSec !== undefined)
      assert.ok(parts.length > 1)
      const words = parts.join(" ").replace(/\[[\d:]+\]/g, "").split(/\s+/).filter(Boolean)
      assert.deepEqual(words, captions.map((c) => c.text), String(timestamps))
    }
  })
  it("always returns at least one unit, even when it exceeds maxChars", () => {
    const r = sliceTranscript(captions, { timestamps: true, maxChars: 5 })
    assert.equal(r.text, "[0:00] word0 word1 word2")
    assert.equal(r.nextStartSec, 30)
  })
})

describe("youtube metadata", () => {
  it("ignores the caption library's placeholder title", () => {
    assert.equal(realTitle("No title found"), undefined)
    assert.equal(realTitle("  "), undefined)
    assert.equal(realTitle("Real"), "Real")
  })
  it("unescapes channel names and titles", () => {
    const html = String.raw`<meta name="title" content="Tom &amp; Jerry &quot;Best&quot;"><script>{"ownerChannelName":"Tom & \"Jerry\" TV","publishDate":"2024-01-02T00:00:00-08:00","viewCount":"123"}</script>`
    assert.deepEqual(parseWatchPage(html), {
      title: 'Tom & Jerry "Best"',
      channelName: 'Tom & "Jerry" TV',
      publishedAt: "2024-01-02T00:00:00-08:00",
      viewCount: "123",
    })
    assert.deepEqual(parseWatchPage("<html>consent</html>"), { title: undefined, channelName: undefined, publishedAt: undefined, viewCount: undefined })
  })
})

describe("http startup", () => {
  it("exits non-zero when the port is taken", async () => {
    const blocker = createServer()
    await new Promise<void>((ok) => blocker.listen(0, "127.0.0.1", ok))
    const port = (blocker.address() as { port: number }).port
    const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts", "--http"], {
      env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
      stdio: ["ignore", "ignore", "pipe"],
    })
    let stderr = ""
    child.stderr.on("data", (d) => (stderr += d))
    const code = await new Promise<number | null>((ok) => child.on("exit", ok))
    blocker.close()
    assert.equal(code, 1, stderr)
    assert.match(stderr, /Failed to listen/)
    assert.doesNotMatch(stderr, /on http:\/\//)
  })
})
