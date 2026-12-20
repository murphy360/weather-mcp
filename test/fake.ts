/** A made-up api.weather.gov. Every place, station and alert here is invented. */
import type { FetchFn } from "../src/fetcher.js";

export const HERE = { latitude: 40.1234, longitude: -80.5678 };
const NWS = "https://api.weather.gov";

const point = {
  properties: {
    forecast: `${NWS}/gridpoints/XYZ/10,20/forecast`,
    forecastHourly: `${NWS}/gridpoints/XYZ/10,20/forecast/hourly`,
    observationStations: `${NWS}/gridpoints/XYZ/10,20/stations`,
    forecastZone: `${NWS}/zones/forecast/ZZZ001`,
    county: `${NWS}/zones/county/ZZC001`,
    timeZone: "America/New_York",
    relativeLocation: { properties: { city: "Exampleville", state: "OH" } },
  },
};

const period = (n: number, name: string, temp: number, short: string) => ({
  number: n,
  name,
  startTime: `2030-01-0${n}T06:00:00-05:00`,
  isDaytime: n % 2 === 1,
  temperature: temp,
  temperatureUnit: "F",
  probabilityOfPrecipitation: {
    unitCode: "wmoUnit:percent",
    value: n === 2 ? 60 : null,
  },
  windSpeed: "5 to 10 mph",
  windDirection: "NW",
  shortForecast: short,
  detailedForecast: `${short}. A made-up paragraph for period ${n}.`,
});

export const forecast = {
  properties: {
    updateTime: "2030-01-01T10:00:00+00:00",
    periods: [
      period(1, "Today", 31, "Partly Sunny"),
      period(2, "Tonight", 22, "Snow Showers Likely"),
      period(3, "Monday", 28, "Mostly Cloudy"),
      period(4, "Monday Night", 19, "Clear"),
    ],
  },
};

const hourly = {
  properties: {
    updateTime: "2030-01-01T10:00:00+00:00",
    periods: [1, 2, 3].map((h) => ({
      ...period(1, "", 30 + h, "Cloudy"),
      startTime: `2030-01-01T1${h}:00:00-05:00`,
    })),
  },
};

const stations = {
  features: [
    { properties: { stationIdentifier: "KXXX", name: "Example Airport" } },
    { properties: { stationIdentifier: "KYYY", name: "Other Field" } },
  ],
};

export const observation = {
  properties: {
    timestamp: "2030-01-01T11:51:00+00:00",
    textDescription: "Light Snow",
    temperature: { unitCode: "wmoUnit:degC", value: -2 },
    dewpoint: { unitCode: "wmoUnit:degC", value: -4 },
    windDirection: { unitCode: "wmoUnit:degree_(angle)", value: 315 },
    windSpeed: { unitCode: "wmoUnit:km_h-1", value: 16.1 },
    windGust: { unitCode: "wmoUnit:km_h-1", value: null },
    barometricPressure: { unitCode: "wmoUnit:Pa", value: 101590 },
    visibility: { unitCode: "wmoUnit:m", value: 4830 },
    relativeHumidity: { unitCode: "wmoUnit:percent", value: 85.4 },
    windChill: { unitCode: "wmoUnit:degC", value: -7 },
    heatIndex: { unitCode: "wmoUnit:degC", value: null },
  },
};

export const alerts = {
  features: [
    {
      id: `${NWS}/alerts/urn:oid:example.1`,
      properties: {
        id: "urn:oid:example.1",
        areaDesc: "Example County",
        sent: "2030-01-01T09:00:00-05:00",
        effective: "2030-01-01T09:00:00-05:00",
        onset: "2030-01-01T18:00:00-05:00",
        expires: "2030-01-02T06:00:00-05:00",
        ends: "2030-01-02T12:00:00-05:00",
        messageType: "Alert",
        severity: "Moderate",
        certainty: "Likely",
        urgency: "Expected",
        event: "Winter Weather Advisory",
        senderName: "NWS Example Office",
        headline: "Winter Weather Advisory issued for an example",
        description: "* WHAT...Snow expected.\n* WHERE...Example County.",
        instruction: "Slow down and use caution while traveling.",
        parameters: {
          NWSheadline: ["WINTER WEATHER ADVISORY IN EFFECT FROM 6 PM"],
        },
      },
    },
  ],
};

export interface FakeOptions {
  /** Status for the daily forecast URL, e.g. 503. */
  forecastStatus?: number;
  noAlerts?: boolean;
  /** Point URL answers 404, as NWS does outside the US. */
  outsideUs?: boolean;
}

export function fakeNws(opts: FakeOptions = {}) {
  const calls: string[] = [];
  const headers: Record<string, string>[] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/geo+json" },
    });
  const fetchFn: FetchFn = async (url, init) => {
    calls.push(url);
    headers.push((init?.headers ?? {}) as Record<string, string>);
    const u = new URL(url);
    if (u.pathname.startsWith("/points/"))
      return opts.outsideUs ? json({ title: "Not found" }, 404) : json(point);
    if (u.pathname.endsWith("/forecast/hourly")) return json(hourly);
    if (u.pathname.endsWith("/forecast"))
      return opts.forecastStatus
        ? json({ title: "Unavailable" }, opts.forecastStatus)
        : json(forecast);
    if (u.pathname.endsWith("/stations")) return json(stations);
    if (u.pathname === "/stations/KXXX/observations/latest")
      return json(observation);
    if (u.pathname === "/alerts/active")
      return json(opts.noAlerts ? { features: [] } : alerts);
    return json({ title: "Not found" }, 404);
  };
  return {
    fetchFn,
    calls,
    headers,
    set: (o: FakeOptions) => Object.assign(opts, o),
  };
}
