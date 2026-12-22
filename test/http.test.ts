import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import request from "supertest";
import { loadConfig, loadHttpConfig, parseApiKeys } from "../src/config.js";
import { createHttpApp } from "../src/http.js";
import { services } from "./client.js";

const PASSWORD = "correct horse battery staple";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const API_KEY = "weather_test_key_that_is_long_enough_0123456789"; // gitleaks:allow (made up for the test)
const BASE = "/mcp/weather";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function setup() {
  const storePath = join(mkdtempSync(join(tmpdir(), "weather-")), "oauth.json");
  const { app } = createHttpApp(services().services, {
    publicUrl: `https://host.example${BASE}`,
    ownerPassword: PASSWORD,
    storePath,
    allowedRedirects: [CALLBACK],
    apiKeys: [{ name: "grok-bot", sha256: sha256(API_KEY) }],
  });
  return app;
}

const rpc = (method: string, id = 1, params: unknown = {}) => ({
  jsonrpc: "2.0",
  id,
  method,
  params:
    method === "initialize"
      ? {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "t", version: "0" },
        }
      : params,
});

test("OAuth sign-in, then tools over HTTP", async () => {
  const app = setup();
  const unauth = await request(app).post(BASE).send(rpc("initialize"));
  assert.equal(unauth.status, 401);
  assert.match(
    unauth.headers["www-authenticate"],
    /oauth-protected-resource\/mcp\/weather/,
  );
  const prm = await request(app).get(
    `/.well-known/oauth-protected-resource${BASE}`,
  );
  assert.equal(prm.body.resource_name, "Weather");

  const reg = await request(app)
    .post(`${BASE}/register`)
    .send({
      client_name: "Claude",
      redirect_uris: [CALLBACK],
      token_endpoint_auth_method: "none",
    });
  assert.equal(reg.status, 201, reg.text);
  const verifier = randomBytes(32).toString("base64url");
  const page = await request(app)
    .get(`${BASE}/authorize`)
    .query({
      client_id: reg.body.client_id,
      redirect_uri: CALLBACK,
      response_type: "code",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state: "s",
      resource: `https://host.example${BASE}`,
    });
  assert.equal(page.status, 200, page.text);
  assert.match(page.text, /<h1>Weather access<\/h1>/);
  assert.match(page.text, /on <b>host\.example\/mcp\/weather<\/b>/);
  assert.doesNotMatch(page.text, /Signal/);
  const requestId = /name="request_id" value="([^"]+)"/.exec(page.text)![1];
  const ok = await request(app)
    .post(`${BASE}/login`)
    .type("form")
    .send({ request_id: requestId, password: PASSWORD });
  assert.equal(ok.status, 302);
  const code = new URL(ok.headers.location).searchParams.get("code")!;
  const tok = await request(app).post(`${BASE}/token`).type("form").send({
    grant_type: "authorization_code",
    client_id: reg.body.client_id,
    code,
    code_verifier: verifier,
    redirect_uri: CALLBACK,
  });
  assert.equal(tok.status, 200, tok.text);

  const mcp = (token: string, body: unknown) =>
    request(app)
      .post(BASE)
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .send(body);
  const init = await mcp(tok.body.access_token, rpc("initialize"));
  assert.equal(init.body.result.serverInfo.name, "weather-mcp");
  const call = await mcp(
    tok.body.access_token,
    rpc("tools/call", 2, {
      name: "weather_forecast",
      arguments: {},
    }),
  );
  assert.match(call.body.result.content[0].text, /Exampleville/);
  assert.equal((await mcp(API_KEY, rpc("tools/list", 3))).status, 200);
  assert.equal((await mcp("not-a-token", rpc("tools/list"))).status, 401);
});

test("healthz says what is on, without a token", async () => {
  const r = await request(setup()).get(`${BASE}/healthz`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.sources, { nws: true, defaultPlace: true });
});

test("config: the default place is optional, and both halves or neither", () => {
  assert.equal(loadConfig({}).defaultPlace, undefined);
  assert.match(loadConfig({}).userAgent, /weather-mcp/);
  assert.deepEqual(
    loadConfig({ DEFAULT_LATITUDE: "40.5", DEFAULT_LONGITUDE: " -80.25" })
      .defaultPlace,
    { latitude: 40.5, longitude: -80.25 },
  );
  assert.throws(
    () => loadConfig({ DEFAULT_LATITUDE: "40.5" }),
    /DEFAULT_LONGITUDE/,
  );
  assert.throws(
    () => loadConfig({ DEFAULT_LATITUDE: "140", DEFAULT_LONGITUDE: "1" }),
    /decimal degrees/,
  );
  assert.equal(loadConfig({ NWS_USER_AGENT: "me" }).userAgent, "me");
  assert.throws(
    () => loadHttpConfig({ PUBLIC_URL: "https://x" }),
    /OWNER_PASSWORD/,
  );
  assert.throws(() => parseApiKeys("bot:nothex"), /sha256/);
});
