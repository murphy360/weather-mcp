/** Text for agents and for the mesh. Facts only, from NWS's own words. */
import type { Alert, Conditions, Forecast, Period, PointInfo } from "./nws.js";

export const placeName = (p: PointInfo) =>
  [p.city, p.state].filter(Boolean).join(", ") || "this point";

const staleNote = (f: { stale: boolean; fetchedAt: string }) =>
  f.stale
    ? `\nNWS did not answer just now. This is its forecast as of ${f.fetchedAt}.`
    : "";

export function formatPeriod(p: Period, detailed: boolean): string {
  // NWS's detailed paragraph already gives the temperature and the chance of precipitation.
  if (detailed) return `${p.name}: ${p.detailedForecast}`;
  const temp =
    p.temperature === null ? "" : `, ${p.temperature}${p.temperatureUnit}`;
  const rain = p.precipitationChance
    ? `, ${p.precipitationChance}% chance of precipitation`
    : "";
  return `${p.name}: ${p.shortForecast}${temp}${rain}`;
}

export function formatForecast(f: Forecast, detailed: boolean): string {
  const head = `Forecast for ${placeName(f.place)}${f.updated ? ` (NWS, updated ${f.updated})` : ""}`;
  const lines = f.periods.map((p) => formatPeriod(p, detailed));
  return [head, ...lines].join("\n") + staleNote(f);
}

export function formatHourly(f: Forecast): string {
  const head = `Hourly forecast for ${placeName(f.place)}${f.updated ? ` (NWS, updated ${f.updated})` : ""}`;
  const lines = f.periods.map((p) => {
    const parts = [
      p.temperature === null ? null : `${p.temperature}${p.temperatureUnit}`,
      p.shortForecast || null,
      p.precipitationChance ? `${p.precipitationChance}% precip` : null,
      p.wind ? `wind ${p.wind}` : null,
    ].filter(Boolean);
    return `${p.startTime ?? p.name}: ${parts.join(", ")}`;
  });
  return [head, ...lines].join("\n") + staleNote(f);
}

export function formatConditions(place: PointInfo, c: Conditions): string {
  const parts = [
    c.description,
    c.temperatureF === null ? null : `${c.temperatureF}F`,
    c.feelsLikeF === null || c.feelsLikeF === c.temperatureF
      ? null
      : `feels like ${c.feelsLikeF}F`,
    c.humidity === null ? null : `humidity ${c.humidity}%`,
    c.windMph === null
      ? null
      : c.windMph === 0
        ? "calm"
        : `wind ${c.windDirection ?? ""} ${c.windMph} mph${c.windGustMph ? ` gusting ${c.windGustMph}` : ""}`.replace(
            "  ",
            " ",
          ),
    c.pressureInHg === null ? null : `pressure ${c.pressureInHg} inHg`,
    c.visibilityMiles === null ? null : `visibility ${c.visibilityMiles} mi`,
  ].filter(Boolean);
  const where = c.stationName ?? c.station ?? "the nearest station";
  return `Now near ${placeName(place)}, at ${where}${c.observedAt ? ` (${c.observedAt})` : ""}: ${parts.join(", ")}`;
}

export function formatAlert(a: Alert, full: boolean): string {
  const head = `${a.event}${a.headline ? `: ${a.headline}` : ""}`;
  const meta = [
    a.severity && `severity ${a.severity}`,
    a.urgency && `urgency ${a.urgency}`,
    a.onset && `from ${a.onset}`,
    (a.ends ?? a.expires) && `until ${a.ends ?? a.expires}`,
  ]
    .filter(Boolean)
    .join(", ");
  const lines = [head, meta && `  ${meta}`, `  id: ${a.id}`];
  if (full) {
    if (a.areas) lines.push(`  Areas: ${a.areas}`);
    if (a.description)
      lines.push(`  ${a.description.replace(/\s*\n\s*/g, " ")}`);
    if (a.instruction)
      lines.push(`  What to do: ${a.instruction.replace(/\s*\n\s*/g, " ")}`);
  }
  return lines.filter(Boolean).join("\n");
}

export function formatAlerts(
  place: PointInfo,
  alerts: Alert[],
  full: boolean,
): string {
  if (!alerts.length) return `No active NWS alerts for ${placeName(place)}.`;
  return [
    `${alerts.length} active NWS alert${alerts.length === 1 ? "" : "s"} for ${placeName(place)}:`,
    ...alerts.map((a) => formatAlert(a, full)),
  ].join("\n");
}

/** Cut to a length, on a word, with an ellipsis. Counts UTF-8 bytes: a mesh packet's limit is bytes. */
export function fit(s: string, maxBytes: number): string {
  const enc = new TextEncoder();
  if (enc.encode(s).length <= maxBytes) return s;
  let out = s;
  while (out && enc.encode(`${out}…`).length > maxBytes) {
    const cut = out.lastIndexOf(" ");
    out = cut > 0 ? out.slice(0, cut) : out.slice(0, -1);
  }
  return `${out.replace(/[,.;:]+$/, "")}…`;
}

/** One short line: alerts first, then now, then the next periods, cut to fit. */
export function brief(
  place: PointInfo,
  forecast: Forecast | null,
  conditions: Conditions | null,
  alerts: Alert[],
  maxBytes: number,
): string {
  const parts: string[] = [];
  if (alerts.length)
    parts.push(`ALERT: ${[...new Set(alerts.map((a) => a.event))].join(", ")}`);
  if (
    conditions &&
    (conditions.temperatureF !== null || conditions.description)
  ) {
    parts.push(
      `Now ${[
        conditions.temperatureF === null ? null : `${conditions.temperatureF}F`,
        conditions.description?.toLowerCase(),
      ]
        .filter(Boolean)
        .join(" ")}`,
    );
  }
  for (const p of forecast?.periods.slice(0, 3) ?? []) {
    parts.push(
      `${p.name}: ${p.shortForecast}${p.temperature === null ? "" : ` ${p.temperature}${p.temperatureUnit}`}`,
    );
  }
  const city = place.city ?? placeName(place);
  return fit(`${city}: ${parts.join(". ")}`, maxBytes);
}
