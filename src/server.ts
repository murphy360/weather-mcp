import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Services } from "./context.js";
import { registerTools } from "./tools.js";

export const VERSION = "0.1.0";

/** What this server has on, for /healthz and the startup line. */
export function describeSources(s: Services) {
  return { nws: true, defaultPlace: Boolean(s.config.defaultPlace) };
}

export function createServer(services: Services): McpServer {
  const server = new McpServer(
    { name: "weather-mcp", version: VERSION },
    {
      instructions:
        "US weather from the National Weather Service (api.weather.gov): the forecast in 12-hour periods (weather_forecast), " +
        "by the hour (weather_hourly), the latest observation from the nearest station (weather_now), active alerts (weather_alerts) " +
        "and everything in one line for a radio message (weather_brief). Each tool takes a latitude and longitude; leave both out for the server's default place. " +
        "NWS covers the United States and its territories only. Pass on an alert's own words; never play one down. " +
        "When an answer says it is stale, say how old it is.",
    },
  );
  registerTools({ server, ...services });
  return server;
}
