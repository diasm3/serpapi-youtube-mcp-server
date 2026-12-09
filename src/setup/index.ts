import { spawn, spawnSync } from "node:child_process"
import { keyFilePath, loadSavedKey, saveKey } from "../config/keyfile.js"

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
    console.log("\nClaude Code already has a 'youtube-data' server. If its config sets SERPAPI_KEY, that key wins over the saved one.")
    return
  }
  if (!(await confirm("\nAdd it to Claude Code for all your projects (claude mcp add -s user)?"))) return
  const r = spawnSync("claude", ["mcp", "add", "youtube-data", "-s", "user", "--", "npx", "-y", "youtube-data-mcp@latest"], { stdio: "inherit" })
  if (r.status !== 0) console.log("Could not add it; run: claude mcp add youtube-data -s user -- npx -y youtube-data-mcp@latest")
}

export async function runSetup(): Promise<number> {
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY)
  console.log("youtube-data-mcp setup — saves a SerpApi key for video info, comments and search.")
  console.log("(Transcripts work without a key.)\n")

  let key: string
  let check: KeyCheck
  if (!interactive) {
    // e.g. `printf %s "$KEY" | npx youtube-data-mcp setup` — keeps the key out of shell history and argv.
    key = await readAll(process.stdin)
    if (!key) {
      console.error("No key on stdin. Run this in a terminal, or pipe the key in.")
      return 1
    }
    check = await checkKey(key)
  } else {
    console.log(`Get a key (free plan available) at ${KEY_PAGE}`)
    if (await confirm("Open that page in your browser?")) openInBrowser(KEY_PAGE)
    for (let attempt = 1; ; attempt++) {
      key = await readLine("\nPaste your SerpApi API key: ", true)
      if (!key) continue
      process.stdout.write("Checking the key... ")
      check = await checkKey(key)
      if (check.ok || attempt === 3) break
      console.log(`not accepted: ${check.message}`)
    }
  }

  if (!check.ok) {
    console.error(`\nThe key was not accepted: ${check.message}`)
    return 1
  }
  const details = describe(check)
  console.log(`OK${details ? ` (${details})` : ""}`)
  console.log(`Saved to ${saveKey(key)} (readable by you only).`)

  if (interactive) await offerClaudeCode()
  console.log(`\nOther MCP clients (Claude Desktop, Cursor, ...) need no key in their config now:\n${CLIENT_JSON}`)
  console.log("\nRestart or reconnect your MCP client to pick up the key.")
  return 0
}

export async function runStatus(): Promise<number> {
  const fromEnv = process.env.SERPAPI_KEY?.trim()
  const saved = loadSavedKey()
  const key = fromEnv || saved
  if (!key) {
    console.log(`No SerpApi key: SERPAPI_KEY is not set and ${keyFilePath()} has none.`)
    console.log("Run `npx youtube-data-mcp setup` to save one. Transcripts work without a key.")
    return 1
  }
  console.log(`Key from: ${fromEnv ? "SERPAPI_KEY environment variable" : keyFilePath()}`)
  const check = await checkKey(key)
  if (!check.ok) {
    console.log(`Not accepted by SerpApi: ${check.message}`)
    return 1
  }
  const details = describe(check)
  console.log(`Valid${details ? ` — ${details}` : ""}`)
  return 0
}

/** Runs a CLI subcommand, or returns undefined when argv names none (start the server). */
export function runCli(argv: string[]): Promise<number> | undefined {
  const [cmd] = argv
  if (cmd === "setup") return runSetup().catch((e: Error) => (console.error(`\n${e.message}`), 1))
  if (cmd === "status") return runStatus().catch((e: Error) => (console.error(e.message), 1))
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log(
      [
        "Usage: youtube-data-mcp [command]",
        "",
        "  (none)    Start the MCP server on stdio",
        "  --http    Start the MCP server on Streamable HTTP (PORT, HOST)",
        "  setup     Save and check a SerpApi key, optionally add the server to Claude Code",
        "  status    Show where the key comes from, whether it works and searches left",
      ].join("\n")
    )
    return Promise.resolve(0)
  }
  return undefined
}
