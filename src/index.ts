#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig, loadHttpConfig } from "./config.js";
import type { Services } from "./context.js";
import { Fetcher } from "./fetcher.js";
import { createHttpApp } from "./http.js";
import { createServer } from "./server.js";

async function main() {
  const config = loadConfig();
  const services: Services = {
    config,
    fetcher: new Fetcher({ userAgent: config.userAgent }),
  };
  const place = config.defaultPlace
    ? `default place ${config.defaultPlace.latitude},${config.defaultPlace.longitude}`
    : "no default place";
  const mode = (process.env.MCP_TRANSPORT ?? "stdio").toLowerCase();

  if (mode === "http") {
    const http = loadHttpConfig();
    const { app, mcpUrl } = createHttpApp(services, http);
    app.listen(http.port, () => {
      console.error(
        `weather-mcp listening on :${http.port}, public MCP URL ${mcpUrl}, ${place}`,
      );
    });
    return;
  }

  const server = createServer(services);
  await server.connect(new StdioServerTransport());
  console.error(`weather-mcp running on stdio, ${place}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
