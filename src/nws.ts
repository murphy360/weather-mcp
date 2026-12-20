/**
 * The National Weather Service API (https://api.weather.gov). Free, no key, US only. Each answer is read
 * defensively: a field NWS leaves out becomes null, never a crash.
 */
import type { Place } from "./config.js";
import { type Fetcher, SourceError } from "./fetcher.js";

export const NWS = "https://api.weather.gov";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const HEADERS = { Accept: "application/geo+json" };

type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** What NWS knows about a point: the town it is near, its forecast office and grid, its zone and county. */
export interface PointInfo {
  city: string | null;
  state: string | null;
  timeZone: string | null;
  forecastUrl: string;
  hourlyUrl: string | null;
  stationsUrl: string | null;
  zone: string | null;
  county: string | null;
}

export interface Period {
  name: string;
  startTime: string | null;
  isDaytime: boolean | null;
  temperature: number | null;
  temperatureUnit: string;
  precipitationChance: number | null;
  wind: string | null;
  shortForecast: string;
  detailedForecast: string;
}

export interface Forecast {
  place: PointInfo;
  updated: string | null;
  periods: Period[];
  fetchedAt: string;
  stale: boolean;
}

export interface Conditions {
  station: string | null;
  stationName: string | null;
  observedAt: string | null;
  description: string | null;
  temperatureF: number | null;
  dewpointF: number | null;
  humidity: number | null;
  windMph: number | null;
  windGustMph: number | null;
  windDirection: string | null;
  feelsLikeF: number | null;
  pressureInHg: number | null;
  visibilityMiles: number | null;
}

export interface Alert {
  id: string;
  event: string;
  headline: string | null;
  severity: string | null;
  urgency: string | null;
  certainty: string | null;
  messageType: string | null;
  sent: string | null;
  onset: string | null;
  expires: string | null;
  ends: string | null;
  areas: string | null;
  sender: string | null;
  description: string | null;
  instruction: string | null;
}

const round = (n: number, places = 0) => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

/** A quantity in NWS's WMO units, converted to the unit the US mesh reads. */
export function toF(q: unknown): number | null {
  const v = num(obj(q).value);
  if (v === null) return null;
  const unit = str(obj(q).unitCode) ?? "wmoUnit:degC";
  return round(unit.endsWith("degF") ? v : (v * 9) / 5 + 32);
}

export function toMph(q: unknown): number | null {
  const v = num(obj(q).value);
  if (v === null) return null;
  const unit = str(obj(q).unitCode) ?? "wmoUnit:km_h-1";
  if (unit.endsWith("m_s-1")) return round(v * 2.23694);
  if (unit.endsWith("mi_h-1")) return round(v);
  return round(v * 0.621371);
}

const COMPASS = [
  "N",
  "NNE",
  "NE",
  "ENE",
  "E",
  "ESE",
  "SE",
  "SSE",
  "S",
  "SSW",
  "SW",
  "WSW",
  "W",
  "WNW",
  "NW",
  "NNW",
];

export function compass(degrees: number | null): string | null {
  if (degrees === null) return null;
  return COMPASS[Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16];
}

/** The last part of an NWS URL, such as OHZ022 from .../zones/forecast/OHZ022. */
const lastPart = (url: string | null) => url?.split("/").pop() ?? null;

export function parsePoint(json: unknown): PointInfo {
  const p = obj(obj(json).properties);
  const rel = obj(obj(p.relativeLocation).properties);
  const forecastUrl = str(p.forecast);
  if (!forecastUrl) {
    throw new SourceError(
      "NWS has no forecast for this point. It covers the United States and its territories only.",
    );
  }
  return {
    city: str(rel.city),
    state: str(rel.state),
    timeZone: str(p.timeZone),
    forecastUrl,
    hourlyUrl: str(p.forecastHourly),
    stationsUrl: str(p.observationStations),
    zone: lastPart(str(p.forecastZone)),
    county: lastPart(str(p.county)),
  };
}

export function parsePeriods(json: unknown): {
  updated: string | null;
  periods: Period[];
} {
  const p = obj(obj(json).properties);
  const periods = arr(p.periods).map((raw): Period => {
    const x = obj(raw);
    const wind = [str(x.windDirection), str(x.windSpeed)]
      .filter(Boolean)
      .join(" ");
    return {
      name: str(x.name) ?? str(x.startTime) ?? "",
      startTime: str(x.startTime),
      isDaytime: typeof x.isDaytime === "boolean" ? x.isDaytime : null,
      temperature: num(x.temperature),
      temperatureUnit: str(x.temperatureUnit) ?? "F",
      precipitationChance: num(obj(x.probabilityOfPrecipitation).value),
      wind: wind || null,
      shortForecast: str(x.shortForecast) ?? "",
      detailedForecast: str(x.detailedForecast) ?? str(x.shortForecast) ?? "",
    };
  });
  return { updated: str(p.updateTime) ?? str(p.generatedAt), periods };
}

export function parseObservation(
  json: unknown,
  station: { id: string | null; name: string | null },
): Conditions {
  const p = obj(obj(json).properties);
  const pa = num(obj(p.barometricPressure).value);
  const visM = num(obj(p.visibility).value);
  return {
    station: station.id,
    stationName: station.name,
    observedAt: str(p.timestamp),
    description: str(p.textDescription),
    temperatureF: toF(p.temperature),
    dewpointF: toF(p.dewpoint),
    humidity:
      num(obj(p.relativeHumidity).value) === null
        ? null
        : round(num(obj(p.relativeHumidity).value)!),
    windMph: toMph(p.windSpeed),
    windGustMph: toMph(p.windGust),
    windDirection: compass(num(obj(p.windDirection).value)),
    feelsLikeF: toF(p.windChill) ?? toF(p.heatIndex),
    pressureInHg: pa === null ? null : round(pa / 3386.39, 2),
    visibilityMiles: visM === null ? null : round(visM / 1609.34, 1),
  };
}

export function parseAlerts(json: unknown): Alert[] {
  return arr(obj(json).features)
    .map((raw): Alert | null => {
      const x = obj(obj(raw).properties);
      const id = str(x.id) ?? str(obj(raw).id);
      const event = str(x.event);
      if (!id || !event) return null;
      const params = obj(x.parameters);
      return {
        id,
        event,
        headline: str(arr(params.NWSheadline)[0]) ?? str(x.headline),
        severity: str(x.severity),
        urgency: str(x.urgency),
        certainty: str(x.certainty),
        messageType: str(x.messageType),
        sent: str(x.sent),
        onset: str(x.onset) ?? str(x.effective),
        expires: str(x.expires),
        ends: str(x.ends),
        areas: str(x.areaDesc),
        sender: str(x.senderName),
        description: str(x.description),
        instruction: str(x.instruction),
      };
    })
    .filter((a): a is Alert => a !== null);
}

/** Four decimal places is what NWS accepts in /points; more answers 301. */
const coord = (n: number) => String(round(n, 4));

/** NWS calls to one point. Each method fetches only what it needs, through the shared cache. */
export class Nws {
  constructor(private readonly f: Fetcher) {}

  private async json(url: string, ttlMs: number, staleOkMs = 0) {
    const got = await this.f.get(url, {
      headers: HEADERS,
      ttlMs,
      staleOkMs: staleOkMs || undefined,
    });
    if (got.body === null) return { json: null, got };
    try {
      return { json: JSON.parse(got.body) as unknown, got };
    } catch {
      throw new SourceError("api.weather.gov sent something that is not JSON.");
    }
  }

  /** The point's metadata. It changes only when NWS redraws its grids, so it is kept a day. */
  async point(place: Place): Promise<PointInfo> {
    const url = `${NWS}/points/${coord(place.latitude)},${coord(place.longitude)}`;
    const { json } = await this.json(url, 24 * HOUR, 7 * 24 * HOUR);
    if (json === null) {
      throw new SourceError(
        "NWS does not know this point. It covers the United States and its territories only.",
      );
    }
    return parsePoint(json);
  }

  /** NWS updates forecasts about hourly. When it answers 503, an answer up to 6 hours old is used, marked stale. */
  async forecast(place: Place, hourly = false): Promise<Forecast> {
    const info = await this.point(place);
    const url = hourly ? info.hourlyUrl : info.forecastUrl;
    if (!url)
      throw new SourceError("NWS has no hourly forecast for this point.");
    const { json, got } = await this.json(url, 30 * MINUTE, 6 * HOUR);
    if (json === null)
      throw new SourceError("NWS has no forecast for this point yet.");
    return {
      place: info,
      ...parsePeriods(json),
      fetchedAt: got.fetchedAt.toISOString(),
      stale: got.stale,
    };
  }

  /** The latest observation from the nearest station that has one. */
  async conditions(
    place: Place,
  ): Promise<{ place: PointInfo; conditions: Conditions }> {
    const info = await this.point(place);
    if (!info.stationsUrl) {
      throw new SourceError("NWS lists no observation station for this point.");
    }
    const { json } = await this.json(
      info.stationsUrl,
      24 * HOUR,
      7 * 24 * HOUR,
    );
    const stations = arr(obj(json).features)
      .map((s) => obj(obj(s).properties))
      .map((p) => ({ id: str(p.stationIdentifier), name: str(p.name) }))
      .filter((s) => s.id)
      .slice(0, 3);
    for (const station of stations) {
      const obs = await this.json(
        `${NWS}/stations/${station.id}/observations/latest`,
        10 * MINUTE,
        2 * HOUR,
      );
      const conditions = parseObservation(obs.json, station);
      if (conditions.temperatureF !== null || conditions.description) {
        return { place: info, conditions };
      }
    }
    throw new SourceError("No nearby station has reported recently.");
  }

  /** Active alerts for the point. Kept one minute: an alert must never wait on the cache. */
  async alerts(place: Place): Promise<{ place: PointInfo; alerts: Alert[] }> {
    const info = await this.point(place);
    const url = `${NWS}/alerts/active?point=${coord(place.latitude)},${coord(place.longitude)}`;
    const { json } = await this.json(url, MINUTE);
    return { place: info, alerts: parseAlerts(json) };
  }
}
