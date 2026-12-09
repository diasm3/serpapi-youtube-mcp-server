import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:net"
import { afterEach, describe, it } from "node:test"

// SerpApi calls are mocked: no network, no real key.
process.env.SERPAPI_KEY = "test-key"
const { hostnames, positiveInt } = await import("../src/config/index.js")
const serpapi = await import("../src/services/serpapi.js")
const { parseWatchPage, realTitle } = await import("../src/services/youtube.js")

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
