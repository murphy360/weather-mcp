export interface Place {
  latitude: number;
  longitude: number;
}

export interface Config {
  /** Where the OAuth store lives in http mode. */
  dataDir: string;
  /** Where a tool asks about when the caller gives no latitude and longitude. None: the caller must give one. */
  defaultPlace?: Place;
  /** Sent to NWS with every request. NWS asks for one that names the application. */
  userAgent: string;
}

const opt = (v: string | undefined) => v?.trim() || undefined;

/** A latitude and longitude in range, or an error that names the setting. */
export function parsePlace(
  lat: string | undefined,
  lon: string | undefined,
): Place | undefined {
  if (!opt(lat) && !opt(lon)) return undefined;
  const latitude = Number(lat);
  const longitude = Number(lon);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    throw new Error(
      "DEFAULT_LATITUDE and DEFAULT_LONGITUDE must both be set, as decimal degrees, e.g. 41.31 and -81.44",
    );
  }
  return { latitude, longitude };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    dataDir: opt(env.DATA_DIR) ?? "./data",
    defaultPlace: parsePlace(env.DEFAULT_LATITUDE, env.DEFAULT_LONGITUDE),
    userAgent:
      opt(env.NWS_USER_AGENT) ??
      "weather-mcp (https://github.com/murphy360/weather-mcp)",
  };
}

export interface HttpConfig {
  port: number;
  publicUrl: string;
  ownerPassword: string;
  storePath: string;
  allowedRedirects: string[];
  staticClients: { clientId: string; redirectUris: string[] }[];
  apiKeys: { name: string; sha256: string }[];
}

/** "grok-bot:<sha256 hex>,other:<sha256 hex>" */
export function parseApiKeys(
  raw: string | undefined,
): { name: string; sha256: string }[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [name, sha256] = entry.split(":").map((s) => s.trim());
      if (!name || !/^[0-9a-f]{64}$/i.test(sha256 ?? "")) {
        throw new Error(
          `MCP_API_KEYS entry "${name}" must look like name:<sha256 hex of the key>`,
        );
      }
      return { name, sha256: sha256.toLowerCase() };
    });
}

/** "grok=https://a/cb|https://b/cb,other=https://c/cb" */
export function parseStaticClients(
  raw: string | undefined,
): { clientId: string; redirectUris: string[] }[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const eq = entry.indexOf("=");
      if (eq < 1)
        throw new Error(
          `OAUTH_STATIC_CLIENTS entry "${entry}" must look like id=https://redirect`,
        );
      const redirectUris = entry
        .slice(eq + 1)
        .split("|")
        .map((u) => u.trim())
        .filter(Boolean);
      for (const u of redirectUris) new URL(u);
      return { clientId: entry.slice(0, eq).trim(), redirectUris };
    });
}

const CLAUDE_CALLBACKS = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
];

export function loadHttpConfig(
  env: NodeJS.ProcessEnv = process.env,
): HttpConfig {
  const publicUrl = env.PUBLIC_URL?.trim();
  if (!publicUrl)
    throw new Error(
      "PUBLIC_URL is required in http mode, e.g. https://example.com/mcp/weather",
    );
  const ownerPassword = env.OWNER_PASSWORD ?? "";
  if (ownerPassword.length < 12)
    throw new Error(
      "OWNER_PASSWORD must be set and at least 12 characters in http mode.",
    );
  const extra = (env.OAUTH_ALLOWED_REDIRECTS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    port: Number(env.PORT ?? 8080),
    publicUrl,
    ownerPassword,
    storePath: env.OAUTH_STORE ?? `${env.DATA_DIR ?? "./data"}/oauth.json`,
    allowedRedirects: [...CLAUDE_CALLBACKS, ...extra],
    staticClients: parseStaticClients(env.OAUTH_STATIC_CLIENTS),
    apiKeys: parseApiKeys(env.MCP_API_KEYS),
  };
}
