import { z } from "zod";
import type { Place } from "./config.js";
import { answer, reads, type ToolContext } from "./context.js";
import {
  brief,
  formatAlerts,
  formatConditions,
  formatForecast,
  formatHourly,
} from "./format.js";
import { Nws } from "./nws.js";

const where = {
  latitude: z
    .number()
    .min(-90)
    .max(90)
    .optional()
    .describe(
      "Decimal degrees. Leave out, with longitude, for the server's default place.",
    ),
  longitude: z
    .number()
    .min(-180)
    .max(180)
    .optional()
    .describe("Decimal degrees, negative west of Greenwich."),
};

/** The caller's point, or the server's default, or an error that says what to send. */
export function pick(
  args: { latitude?: number; longitude?: number },
  fallback: Place | undefined,
): Place {
  if (args.latitude !== undefined && args.longitude !== undefined) {
    return { latitude: args.latitude, longitude: args.longitude };
  }
  if (args.latitude !== undefined || args.longitude !== undefined) {
    throw new Error("Send both latitude and longitude, or neither.");
  }
  if (!fallback) {
    throw new Error(
      "This server has no default place. Send a latitude and longitude.",
    );
  }
  return fallback;
}

export function registerTools(ctx: ToolContext) {
  const { server, config } = ctx;
  const nws = new Nws(ctx.fetcher);
  const place = (a: { latitude?: number; longitude?: number }) =>
    pick(a, config.defaultPlace);

  server.registerTool(
    "weather_forecast",
    {
      title: "Weather forecast",
      description:
        "The NWS forecast in 12-hour periods (Today, Tonight, Monday, ...) for a US point: each period's forecast, temperature and chance of precipitation. " +
        "detail 'short' gives NWS's short words (\"Snow Showers\"); 'detailed' its full paragraph.",
      inputSchema: {
        ...where,
        periods: z
          .number()
          .int()
          .min(1)
          .max(14)
          .default(3)
          .describe("How many 12-hour periods, from now. 14 is a week."),
        detail: z.enum(["short", "detailed"]).default("detailed"),
      },
      annotations: reads,
    },
    (a) =>
      answer(async () => {
        const f = await nws.forecast(place(a));
        const shown = { ...f, periods: f.periods.slice(0, a.periods) };
        return {
          text: formatForecast(shown, a.detail === "detailed"),
          data: { ...shown },
        };
      }),
  );

  server.registerTool(
    "weather_hourly",
    {
      title: "Hourly forecast",
      description:
        'The NWS hourly forecast for a US point: temperature, sky, chance of precipitation and wind for each hour ahead. Use it for questions like "will it rain at 3".',
      inputSchema: {
        ...where,
        hours: z.number().int().min(1).max(156).default(12),
      },
      annotations: reads,
    },
    (a) =>
      answer(async () => {
        const f = await nws.forecast(place(a), true);
        const shown = { ...f, periods: f.periods.slice(0, a.hours) };
        return { text: formatHourly(shown), data: { ...shown } };
      }),
  );

  server.registerTool(
    "weather_now",
    {
      title: "Current conditions",
      description:
        "The latest observation from the nearest NWS station to a US point: sky, temperature, feels-like, humidity, wind, pressure and visibility, with the station and the time it reported.",
      inputSchema: where,
      annotations: reads,
    },
    (a) =>
      answer(async () => {
        const { place: info, conditions } = await nws.conditions(place(a));
        return {
          text: formatConditions(info, conditions),
          data: { place: info, conditions },
        };
      }),
  );

  server.registerTool(
    "weather_alerts",
    {
      title: "Active weather alerts",
      description:
        "Every active NWS alert (warnings, watches, advisories, statements) covering a US point, newest first. " +
        "Each has a stable id: a program that broadcasts alerts can remember the ids it has sent, and a changed alert comes with a new id and messageType Update. " +
        "full: true adds the description and what to do.",
      inputSchema: {
        ...where,
        full: z.boolean().default(false),
      },
      annotations: reads,
    },
    (a) =>
      answer(async () => {
        const { place: info, alerts } = await nws.alerts(place(a));
        return {
          text: formatAlerts(info, alerts, a.full),
          data: { place: info, alerts },
        };
      }),
  );

  server.registerTool(
    "weather_brief",
    {
      title: "Weather in one line",
      description:
        "Alerts, current conditions and the next three periods in one line, cut to max_bytes (default 200, one Meshtastic text message). " +
        "For a radio broadcast or a quick answer. A part NWS cannot give right now is left out, not an error.",
      inputSchema: {
        ...where,
        max_bytes: z.number().int().min(60).max(2000).default(200),
      },
      annotations: reads,
    },
    (a) =>
      answer(async () => {
        const p = place(a);
        const info = await nws.point(p);
        const [forecast, now, alerts] = await Promise.all([
          nws.forecast(p).catch(() => null),
          nws.conditions(p).catch(() => null),
          nws.alerts(p).catch(() => null),
        ]);
        if (!forecast && !now) {
          throw new Error(
            "NWS gave neither a forecast nor an observation just now. Try again in a few minutes.",
          );
        }
        const text = brief(
          info,
          forecast,
          now?.conditions ?? null,
          alerts?.alerts ?? [],
          a.max_bytes,
        );
        return {
          text,
          data: {
            text,
            place: info,
            alertsChecked: alerts !== null,
            stale: forecast?.stale ?? false,
          },
        };
      }),
  );
}
