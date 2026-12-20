import assert from "node:assert/strict";
import { test } from "node:test";
import { fit } from "../src/format.js";
import { compass, parseAlerts, parsePeriods, toF, toMph } from "../src/nws.js";
import { pick } from "../src/tools.js";
import { connect } from "./client.js";
import { HERE } from "./fake.js";

test("the server offers the five weather tools", async () => {
  const { tools } = await connect();
  assert.deepEqual(await tools(), [
    "weather_alerts",
    "weather_brief",
    "weather_forecast",
    "weather_hourly",
    "weather_now",
  ]);
});

test("forecast: the default place, three periods, NWS's words", async () => {
  const { call, net } = await connect();
  const r = await call("weather_forecast");
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /Forecast for Exampleville, OH/);
  assert.match(
    r.text,
    /Tonight: Snow Showers Likely\. A made-up paragraph for period 2\., 22F/,
  );
  assert.doesNotMatch(r.text, /Monday Night/);
  assert.equal((r.data.periods as unknown[]).length, 3);
  assert.ok(
    net.calls[0].endsWith(`/points/${HERE.latitude},${HERE.longitude}`),
  );
  assert.equal(net.headers[0]["User-Agent"], "weather-mcp-test");
  assert.equal(net.headers[0].Accept, "application/geo+json");
});

test("forecast: short detail carries the chance of precipitation", async () => {
  const { call } = await connect();
  const r = await call("weather_forecast", { detail: "short", periods: 4 });
  assert.match(
    r.text,
    /Tonight: Snow Showers Likely, 22F, 60% chance of precipitation/,
  );
  assert.match(r.text, /Monday Night: Clear, 19F/);
});

test("forecast: a 503 from NWS falls back to the last answer, marked stale", async () => {
  const { call, net } = await connect();
  await call("weather_forecast");
  net.set({ forecastStatus: 503 });
  // Past the 30 minute freshness: make every cached entry old.
  const real = Date.now;
  Date.now = () => real() + 31 * 60_000;
  try {
    const r = await call("weather_forecast");
    assert.equal(r.isError, false, r.text);
    assert.match(r.text, /NWS did not answer just now/);
    assert.equal(r.data.stale, true);
  } finally {
    Date.now = real;
  }
});

test("forecast: a 503 with nothing cached is a readable error", async () => {
  const { call } = await connect({}, { forecastStatus: 503 });
  const r = await call("weather_forecast");
  assert.equal(r.isError, true);
  assert.match(r.text, /api\.weather\.gov answered 503/);
});

test("a point outside the US says NWS covers the US only", async () => {
  const { call } = await connect({}, { outsideUs: true });
  const r = await call("weather_forecast", { latitude: 51.5, longitude: -0.1 });
  assert.equal(r.isError, true);
  assert.match(r.text, /United States/);
});

test("no default place: the tool asks for a latitude and longitude", async () => {
  const { call } = await connect({ defaultPlace: undefined });
  const r = await call("weather_now");
  assert.equal(r.isError, true);
  assert.match(r.text, /no default place/);
});

test("hourly: one line per hour", async () => {
  const { call } = await connect();
  const r = await call("weather_hourly", { hours: 2 });
  assert.match(r.text, /Hourly forecast for Exampleville, OH/);
  assert.match(
    r.text,
    /2030-01-01T11:00:00-05:00: 31F, Cloudy, wind NW 5 to 10 mph/,
  );
  assert.doesNotMatch(r.text, /T13:00/);
});

test("now: units converted for a US reader", async () => {
  const { call } = await connect();
  const r = await call("weather_now");
  assert.match(
    r.text,
    /Now near Exampleville, OH, at Example Airport \(2030-01-01T11:51:00\+00:00\): Light Snow, 28F, feels like 19F, humidity 85%, wind NW 10 mph, pressure 30 inHg, visibility 3 mi/,
  );
});

test("alerts: the event, the NWS headline and the id; full adds what to do", async () => {
  const { call } = await connect();
  const short = await call("weather_alerts");
  assert.match(short.text, /1 active NWS alert for Exampleville, OH/);
  assert.match(
    short.text,
    /Winter Weather Advisory: WINTER WEATHER ADVISORY IN EFFECT FROM 6 PM/,
  );
  assert.match(short.text, /id: urn:oid:example\.1/);
  assert.doesNotMatch(short.text, /Slow down/);
  const full = await call("weather_alerts", { full: true });
  assert.match(full.text, /What to do: Slow down/);
  assert.match(full.text, /\* WHAT\.\.\.Snow expected\. \* WHERE/);
  const a = (full.data.alerts as { id: string; messageType: string }[])[0];
  assert.equal(a.id, "urn:oid:example.1");
  assert.equal(a.messageType, "Alert");
});

test("alerts: none is said plainly", async () => {
  const { call } = await connect({}, { noAlerts: true });
  const r = await call("weather_alerts");
  assert.equal(r.text, "No active NWS alerts for Exampleville, OH.");
});

test("brief: alerts first, fits one mesh message", async () => {
  const { call } = await connect();
  const r = await call("weather_brief");
  assert.equal(r.isError, false, r.text);
  assert.match(
    r.text,
    /^Exampleville: ALERT: Winter Weather Advisory\. Now 28F light snow\. Today: Partly Sunny 31F/,
  );
  assert.ok(new TextEncoder().encode(r.text).length <= 200);
  const tiny = await call("weather_brief", { max_bytes: 60 });
  assert.ok(new TextEncoder().encode(tiny.text).length <= 60);
  assert.match(tiny.text, /…$/);
});

test("brief: a failed forecast leaves it out instead of failing", async () => {
  const { call } = await connect({}, { forecastStatus: 500 });
  const r = await call("weather_brief");
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /Now 28F light snow$/);
});

test("pick: both, neither, or one of the two", () => {
  assert.deepEqual(pick({ latitude: 1, longitude: 2 }, HERE), {
    latitude: 1,
    longitude: 2,
  });
  assert.deepEqual(pick({}, HERE), HERE);
  assert.throws(
    () => pick({ latitude: 1 }, HERE),
    /both latitude and longitude/,
  );
});

test("units and parsers read defensively", () => {
  assert.equal(toF({ value: 0, unitCode: "wmoUnit:degC" }), 32);
  assert.equal(toF({ value: null }), null);
  assert.equal(toMph({ value: 10, unitCode: "wmoUnit:m_s-1" }), 22);
  assert.equal(compass(0), "N");
  assert.equal(compass(350), "N");
  assert.equal(compass(225), "SW");
  assert.deepEqual(parsePeriods({}), { updated: null, periods: [] });
  assert.deepEqual(
    parseAlerts({ features: [{ properties: { id: "x" } }, "junk"] }),
    [],
  );
});

test("fit cuts on a word and counts bytes", () => {
  assert.equal(fit("short", 200), "short");
  const out = fit("one two three four five", 16);
  assert.equal(out, "one two three…");
  assert.ok(new TextEncoder().encode(fit("é".repeat(100), 21)).length <= 21);
});
