import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Config } from "../src/config.js";
import type { Services } from "../src/context.js";
import { Fetcher } from "../src/fetcher.js";
import { createServer } from "../src/server.js";
import { type FakeOptions, fakeNws, HERE } from "./fake.js";

export function services(config: Partial<Config> = {}, fake: FakeOptions = {}) {
  const net = fakeNws(fake);
  const s: Services = {
    config: {
      dataDir: "/nonexistent",
      userAgent: "weather-mcp-test",
      defaultPlace: HERE,
      ...config,
    },
    fetcher: new Fetcher({
      fetchFn: net.fetchFn,
      userAgent: "weather-mcp-test",
      retryWaitMs: 0,
    }),
  };
  return { services: s, net };
}

/** An MCP client connected in memory to a server over the fake NWS. */
export async function connect(
  config: Partial<Config> = {},
  fake: FakeOptions = {},
) {
  const { services: s, net } = services(config, fake);
  const server = createServer(s);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      content: { text: string }[];
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
    };
    return {
      text: r.content.map((c) => c.text).join("\n"),
      data: r.structuredContent ?? {},
      isError: r.isError === true,
    };
  };
  const tools = async () =>
    (await client.listTools()).tools.map((t) => t.name).sort();
  return { client, call, tools, net };
}
