import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Config } from "./config.js";
import { type Fetcher, SourceError } from "./fetcher.js";

/** The long-lived parts every per-request MCP server shares. */
export interface Services {
  config: Config;
  fetcher: Fetcher;
}

export interface ToolContext extends Services {
  server: McpServer;
}

/** A tool's answer: text for the agent, and the same facts as structured data for a program such as the mesh bot. */
export interface Answer {
  text: string;
  data: Record<string, unknown>;
}

/** Runs a tool body; a source that fails becomes a plain error the agent can read, not a crash. */
export async function answer(fn: () => Promise<Answer>) {
  try {
    const { text, data } = await fn();
    return {
      content: [{ type: "text" as const, text }],
      structuredContent: data,
    };
  } catch (err) {
    const msg =
      err instanceof SourceError
        ? err.message
        : err instanceof Error
          ? err.message
          : String(err);
    return { content: [{ type: "text" as const, text: msg }], isError: true };
  }
}

export const reads = { readOnlyHint: true, openWorldHint: true } as const;
