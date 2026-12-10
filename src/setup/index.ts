import { spawn, spawnSync } from "node:child_process"
import { keyFilePath, loadSavedKey, saveKey, type KeyName } from "../config/keyfile.js"
import { ENABLE_URL, requestYouTube } from "../services/ytapi.js"

const KEY_PAGE = "https://serpapi.com/manage-api-key"
const ACCOUNT_API = "https://serpapi.com/account.json" // free: does not use search credits

export type KeyCheck = { ok: true; plan?: string; searchesLeft?: number } | { ok: false; message: string }

/** Validates a key against SerpApi's Account API. Messages never contain the key. */
export async function checkKey(key: string): Promise<KeyCheck> {
  const url = new URL(ACCOUNT_API)
  url.searchParams.set("api_key", key)
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok || typeof body.error === "string") {
      return { ok: false, message: typeof body.error === "string" ? body.error : `SerpApi answered ${response.status}` }
    }
    const left = body.total_searches_left ?? body.plan_searches_left
    return {
      ok: true,
      plan: typeof body.plan_name === "string" ? body.plan_name : undefined,
      searchesLeft: typeof left === "number" ? left : undefined,
    }
  } catch (error) {
    return { ok: false, message: `Could not reach SerpApi (${error instanceof Error ? error.message : String(error)})` }
  }
}

/** Validates a YouTube Data API key with one 1-unit call. Messages never contain the key. */
export async function checkYouTubeKey(key: string): Promise<KeyCheck> {
  try {
    await requestYouTube("videos", { part: "id", id: "dQw4w9WgXcQ" }, key, AbortSignal.timeout(15_000))
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, message: /^YouTube Data API|quota/i.test(message) ? message : `Could not reach the YouTube Data API (${message})` }
  }
}

export type Provider = "youtube" | "serpapi"

const PROVIDERS = {
  youtube: {
    label: "YouTube Data API",
    keyName: "youtubeApiKey" as KeyName,
    env: "YOUTUBE_API_KEY",
    check: checkYouTubeKey,
    page: "https://console.cloud.google.com/apis/credentials",
    steps: [
      "Free with a Google account: 10,000 units a day (a search costs 100, everything else 1).",
      `  1. Enable "YouTube Data API v3" for a Google Cloud project: ${ENABLE_URL}`,
      "  2. Create a key: https://console.cloud.google.com/apis/credentials  (Create credentials > API key)",
      "     Restricting the key to YouTube Data API v3 is a good idea.",
    ],
  },
  serpapi: {
    label: "SerpApi",
    keyName: "serpApiKey" as KeyName,
    env: "SERPAPI_KEY",
    check: checkKey,
    page: KEY_PAGE,
    steps: [`Get a key (free plan available) at ${KEY_PAGE}`],
  },
} as const

/** Google API keys are "AIza" + 35 characters; anything else is taken for a SerpApi key. */
export const guessProvider = (key: string): Provider => (/^AIza[\w-]{35}$/.test(key) ? "youtube" : "serpapi")

const describe = (c: Extract<KeyCheck, { ok: true }>) =>
  [c.plan && `plan: ${c.plan}`, c.searchesLeft !== undefined && `searches left: ${c.searchesLeft}`].filter(Boolean).join(", ")

/**
 * Reads one line from the terminal in raw mode, echoing "*" for secrets. Every prompt uses this
 * (no readline): mixing the two can leave the terminal echoing the first characters of a key.
 */
function readLine(prompt: string, secret = false): Promise<string> {
  const stdin = process.stdin
  return new Promise((resolve, reject) => {
    let value = ""
    stdin.setRawMode(true)
    stdin.setEncoding("utf8")
    process.stdout.write(prompt)
    const finish = (fn: () => void) => {
      stdin.off("data", onData)
      stdin.setRawMode(false)
      stdin.pause()
      process.stdout.write("\n")
      fn()
    }
    const onData = (chunk: string) => {
      try {
        read(chunk)
      } catch (error) {
        finish(() => reject(error)) // never leave the terminal in raw mode
      }
    }
    const read = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return finish(() => resolve(value.trim()))
        if (ch === "\u0003" || ch === "\u0004") return finish(() => reject(new Error("Cancelled")))
        if (ch === "\u007f" || ch === "\b") {
          if (value) {
            value = value.slice(0, -1)
            process.stdout.write("\b \b")
          }
        } else if (ch >= " ") {
          value += ch
          process.stdout.write(secret ? "*" : ch)
        }
      }
    }
    stdin.on("data", onData)
    stdin.resume()
  })
}

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  let data = ""
  for await (const chunk of stream) data += chunk
  return data.trim()
}

async function confirm(question: string): Promise<boolean> {
  return !/^n/i.test(await readLine(`${question} [Y/n] `))
}

function openInBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]]
  try {
    spawn(cmd, args as string[], { stdio: "ignore", detached: true }).on("error", () => {}).unref()
  } catch {
    /* the URL is printed anyway */
  }
}

const hasClaude = () => spawnSync("claude", ["--version"], { stdio: "ignore" }).status === 0

const CLIENT_JSON = `{
  "mcpServers": {
    "youtube-data": { "command": "npx", "args": ["-y", "youtube-data-mcp@latest"] }
  }
}`

async function offerClaudeCode(): Promise<void> {
  if (!hasClaude()) return
  if (spawnSync("claude", ["mcp", "get", "youtube-data"], { stdio: "ignore" }).status === 0) {
    console.log("\nClaude Code already has a 'youtube-data' server. If its config sets SERPAPI_KEY or YOUTUBE_API_KEY, that key wins over the saved one.")
    return
  }
  if (!(await confirm("\nAdd it to Claude Code for all your projects (claude mcp add -s user)?"))) return
  const r = spawnSync("claude", ["mcp", "add", "youtube-data", "-s", "user", "--", "npx", "-y", "youtube-data-mcp@latest"], { stdio: "inherit" })
  if (r.status !== 0) console.log("Could not add it; run: claude mcp add youtube-data -s user -- npx -y youtube-data-mcp@latest")
}

async function chooseProvider(): Promise<Provider> {
  console.log("Which API should video info, comments and search use?")
  console.log("  1) YouTube Data API — official, free daily quota, needs a Google account")
  console.log("  2) SerpApi          — search filters and chapters, 20 comments a page, paid beyond the free plan")
  console.log("You can run setup again to add the other one; with both, the Data API goes first.")
  for (;;) {
    const answer = await readLine("Choose [1]: ")
    if (answer === "" || answer === "1") return "youtube"
    if (answer === "2") return "serpapi"
  }
}

export async function runSetup(arg?: string): Promise<number> {
  if (arg !== undefined && arg !== "youtube" && arg !== "serpapi") {
    console.error(`Unknown provider "${arg}". Use: youtube-data-mcp setup [youtube|serpapi]`)
    return 1
  }
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY)
  console.log("youtube-data-mcp setup — saves an API key for video info, comments and search.")
  console.log("(Transcripts work without a key.)\n")

  let provider = arg as Provider | undefined
  let key: string
  let check: KeyCheck
  if (!interactive) {
    // e.g. `printf %s "$KEY" | npx youtube-data-mcp setup` — keeps the key out of shell history and argv.
    key = await readAll(process.stdin)
    if (!key) {
      console.error("No key on stdin. Run this in a terminal, or pipe the key in.")
      return 1
    }
    provider ??= guessProvider(key)
    check = await PROVIDERS[provider].check(key)
  } else {
    provider ??= await chooseProvider()
    const p = PROVIDERS[provider]
    console.log(`\n${p.steps.join("\n")}`)
    if (await confirm("Open the key page in your browser?")) openInBrowser(p.page)
    for (let attempt = 1; ; attempt++) {
      key = await readLine(`\nPaste your ${p.label} key: `, true)
      if (!key) continue
      process.stdout.write("Checking the key... ")
      check = await p.check(key)
      if (check.ok || attempt === 3) break
      console.log(`not accepted: ${check.message}`)
    }
  }

  const p = PROVIDERS[provider]
  if (!check.ok) {
    console.error(`\nThe ${p.label} key was not accepted: ${check.message}`)
    return 1
  }
  const details = describe(check)
  console.log(`OK${details ? ` (${details})` : ""}`)
  console.log(`Saved the ${p.label} key to ${saveKey(key, p.keyName)} (readable by you only).`)

  if (interactive) await offerClaudeCode()
  console.log(`\nOther MCP clients (Claude Desktop, Cursor, ...) need no key in their config now:\n${CLIENT_JSON}`)
  console.log("\nRestart or reconnect your MCP client to pick up the key.")
  return 0
}

export async function runStatus(): Promise<number> {
  let working = 0
  let found = 0
  for (const p of [PROVIDERS.youtube, PROVIDERS.serpapi]) {
    const fromEnv = process.env[p.env]?.trim()
    const key = fromEnv || loadSavedKey(p.keyName)
    if (!key) {
      console.log(`${p.label}: no key (${p.env} is not set and ${keyFilePath()} has none)`)
      continue
    }
    found++
    const check = await p.check(key)
    const from = fromEnv ? `${p.env} environment variable` : keyFilePath()
    if (!check.ok) {
      console.log(`${p.label}: key from ${from} was not accepted — ${check.message}`)
      continue
    }
    working++
    const details = describe(check)
    console.log(`${p.label}: valid, key from ${from}${details ? ` — ${details}` : ""}`)
  }
  if (!found) console.log("No API key. Run `npx youtube-data-mcp setup` to save one. Transcripts work without a key.")
  else if (working) console.log(`Video info, comments and search use ${process.env.YOUTUBE_API_KEY?.trim() || loadSavedKey("youtubeApiKey") ? "the YouTube Data API first" : "SerpApi"}.`)
  return working ? 0 : 1
}

/** Runs a CLI subcommand, or returns undefined when argv names none (start the server). */
export function runCli(argv: string[]): Promise<number> | undefined {
  const [cmd] = argv
  if (cmd === "setup") return runSetup(argv[1]).catch((e: Error) => (console.error(`\n${e.message}`), 1))
  if (cmd === "status") return runStatus().catch((e: Error) => (console.error(e.message), 1))
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log(
      [
        "Usage: youtube-data-mcp [command]",
        "",
        "  (none)    Start the MCP server on stdio",
        "  --http    Start the MCP server on Streamable HTTP (PORT, HOST)",
        "  setup [youtube|serpapi]",
        "            Save and check a YouTube Data API or SerpApi key, optionally add the server to Claude Code",
        "  status    Show which keys are set, where they come from and whether they work",
      ].join("\n")
    )
    return Promise.resolve(0)
  }
  return undefined
}
