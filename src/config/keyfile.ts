import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

/**
 * Where `youtube-data-mcp setup` keeps the SerpApi key, so MCP client configs need no secret:
 * $XDG_CONFIG_HOME or ~/.config on macOS/Linux, %APPDATA% on Windows.
 */
export function keyFilePath(): string {
  const base =
    process.env.XDG_CONFIG_HOME ||
    (process.platform === "win32" ? process.env.APPDATA || join(homedir(), "AppData", "Roaming") : join(homedir(), ".config"))
  return join(base, "youtube-data-mcp", "config.json")
}

/** The saved key, or undefined when there is no (readable, valid) file. Never throws. */
export function loadSavedKey(): string | undefined {
  try {
    const data = JSON.parse(readFileSync(keyFilePath(), "utf8")) as { serpApiKey?: unknown }
    return typeof data.serpApiKey === "string" && data.serpApiKey.trim() ? data.serpApiKey.trim() : undefined
  } catch {
    return undefined
  }
}

/** Saves the key readable by the current user only. Returns the file path. */
export function saveKey(key: string): string {
  const file = keyFilePath()
  const dir = join(file, "..")
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== "win32") chmodSync(dir, 0o700) // mkdirSync keeps the mode of an existing directory
  writeFileSync(file, `${JSON.stringify({ serpApiKey: key.trim() }, null, 2)}\n`, { mode: 0o600 })
  chmodSync(file, 0o600) // writeFileSync keeps the mode of an existing file
  return file
}
