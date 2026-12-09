#!/usr/bin/env node
import { createMcpExpressApp } from "@modelcontextprotocol/express"
import { toNodeHandler } from "@modelcontextprotocol/node"
import { createMcpHandler } from "@modelcontextprotocol/server"
import { serveStdio } from "@modelcontextprotocol/server/stdio"
import { config, validateConfig } from "./config/index.js"
import { createServer } from "./server.js"
import { runCli } from "./setup/index.js"

// stdout is the stdio protocol channel — log with console.error only.

function startStdio(): void {
  const handle = serveStdio(createServer)
  const stop = () => void handle.close().finally(() => process.exit(0))
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)
  console.error(`${config.server.name} ${config.server.version} running on stdio`)
}

function startHttp(): void {
  const { host, port, allowedHosts, allowedOrigins } = config.http
  // Stateless Streamable HTTP: a fresh server per request, 2025-era clients served from the same factory.
  const handler = createMcpHandler(createServer)
  // Host/Origin validation (DNS rebinding) is on for localhost binds; pass ALLOWED_HOSTS when binding wider.
  const app = createMcpExpressApp({ host, allowedHosts, allowedOrigins })
  const mcp = toNodeHandler(handler)

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", server: config.server.name, version: config.server.version })
  })
  app.all("/mcp", (req, res) => void mcp(req, res, req.body))

  // Express 5 also calls this callback with the bind error (EADDRINUSE, EADDRNOTAVAIL, ...).
  const listener = app.listen(port, host, (error?: Error) => {
    if (error) {
      console.error(`Failed to listen on ${host}:${port}: ${error.message}`)
      process.exit(1)
    }
    console.error(`${config.server.name} ${config.server.version} on http://${host}:${port}/mcp (health: /health)`)
    if (!["127.0.0.1", "localhost", "::1"].includes(host) && !allowedHosts) {
      console.error("Warning: bound beyond localhost without ALLOWED_HOSTS — Host header validation is off.")
    }
  })
  const stop = async () => {
    await handler.close()
    listener.close(() => process.exit(0))
  }
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)
}

const cli = runCli(process.argv.slice(2))
if (cli) {
  cli.then((code) => process.exit(code))
} else {
  validateConfig()
  if (process.argv.includes("--http") || process.env.MCP_TRANSPORT === "http") {
    startHttp()
  } else {
    startStdio()
  }
}
