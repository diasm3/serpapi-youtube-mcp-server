import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

/**
 * Where `youtube-data-mcp setup` keeps the API keys, so MCP client configs need no secret:
 * $XDG_CONFIG_HOME or ~/.config on macOS/Linux, %APPDATA% on Windows.
 */
export function keyFilePath(): string {
  const base =
    process.env.XDG_CONFIG_HOME ||
    (process.platform === "win32" ? process.env.APPDATA || join(homedir(), "AppData", "Roaming") : join(homedir(), ".config"))
  return join(base, "youtube-data-mcp", "config.json")
}

export type KeyName = "serpApiKey" | "youtubeApiKey"

function readFile(): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(readFileSync(keyFilePath(), "utf8"))
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** The saved key, or undefined when there is no (readable, valid) file. Never throws. */
export function loadSavedKey(name: KeyName = "serpApiKey"): string | undefined {
  const value = readFile()[name]
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

/** Saves the key readable by the current user only, keeping the other provider's key. Returns the file path. */
export function saveKey(key: string, name: KeyName = "serpApiKey"): string {
  const file = keyFilePath()
  const dir = join(file, "..")
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== "win32") chmodSync(dir, 0o700) // mkdirSync keeps the mode of an existing directory
  writeFileSync(file, `${JSON.stringify({ ...readFile(), [name]: key.trim() }, null, 2)}\n`, { mode: 0o600 })
  chmodSync(file, 0o600) // writeFileSync keeps the mode of an existing file
  return file
}
