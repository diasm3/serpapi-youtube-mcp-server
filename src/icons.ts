import type { Icon } from "@modelcontextprotocol/server"

// Inline SVG (a play button), so hosts can show it without fetching anything.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect x="2" y="8" width="44" height="32" rx="9" fill="#e62117"/><path d="M20 17v14l12-7z" fill="#fff"/></svg>`

export const ICONS: Icon[] = [{ src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`, mimeType: "image/svg+xml", sizes: ["any"] }]
