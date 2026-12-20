/**
 * Calls the real api.weather.gov for one point and prints each tool's answer. Run by hand or by the live-check
 * workflow; CI's tests never call NWS. LIVE_LATITUDE and LIVE_LONGITUDE pick the point (default: Twinsburg, Ohio).
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../src/config.js";
import { Fetcher } from "../src/fetcher.js";
import { createServer } from "../src/server.js";

const latitude = Number(process.env.LIVE_LATITUDE ?? 41.3126);
const longitude = Number(process.env.LIVE_LONGITUDE ?? -81.4401);
const config = loadConfig();
const server = createServer({
  config,
  fetcher: new Fetcher({ userAgent: config.userAgent }),
});
const [a, b] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: "live-check", version: "0" });
await Promise.all([server.connect(a), client.connect(b)]);

let failed = 0;
for (const name of [
  "weather_forecast",
  "weather_hourly",
  "weather_now",
  "weather_alerts",
  "weather_brief",
]) {
  const r = (await client.callTool({
    name,
    arguments: { latitude, longitude },
  })) as { content: { text: string }[]; isError?: boolean };
  const text = r.content.map((c) => c.text).join("\n");
  console.log(`\n== ${name}${r.isError ? " (ERROR)" : ""}\n${text}`);
  if (r.isError) failed++;
}
process.exit(failed ? 1 : 0);
