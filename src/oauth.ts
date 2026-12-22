import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Response } from "express";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidTargetError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type {
  AuthorizationParams,
  OAuthServerProvider,
} from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type {
  OAuthClientInformationFull,
  OAuthTokenRevocationRequest,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";

const ACCESS_TTL = 60 * 60; // 1 hour
const REFRESH_TTL = 90 * 24 * 60 * 60; // 90 days
const CODE_TTL = 5 * 60;
const PENDING_TTL = 10 * 60;

const now = () => Math.floor(Date.now() / 1000);
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const secret = () => randomBytes(32).toString("base64url");

interface StoredToken {
  kind: "access" | "refresh";
  clientId: string;
  expiresAt: number;
  resource?: string;
}

interface StoreFile {
  clients: Record<string, OAuthClientInformationFull>;
  /** Keyed by sha256 of the token; raw tokens are never written to disk. */
  tokens: Record<string, StoredToken>;
}

interface Pending {
  client: OAuthClientInformationFull;
  params: AuthorizationParams;
  expiresAt: number;
}

interface Code {
  clientId: string;
  codeChallenge: string;
  redirectUri: string;
  resource?: string;
  expiresAt: number;
}

export interface OwnerOAuthOptions {
  /** Where clients, token hashes and nothing else are persisted. */
  storePath: string;
  ownerPassword: string;
  /** Canonical URL of the MCP endpoint, used as the token audience. */
  resourceUrl: string;
  /** Path the login form posts to. */
  loginPath: string;
  /** Exact redirect URIs allowed at registration. Loopback URIs are always allowed. */
  allowedRedirects: string[];
  /** Pre-registered public clients for apps that ask for a client ID instead of registering. */
  staticClients?: StaticClient[];
  /** Long-lived keys for agents that send a fixed Bearer header instead of signing in. */
  apiKeys?: ApiKey[];
}

export interface ApiKey {
  name: string;
  /** Hex SHA-256 of the key; the key itself is never stored. */
  sha256: string;
}

export interface StaticClient {
  clientId: string;
  redirectUris: string[];
}

export function isLoopback(uri: string): boolean {
  try {
    const u = new URL(uri);
    return (
      u.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
    );
  } catch {
    return false;
  }
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

/**
 * A single-user OAuth 2.1 authorization server. Anyone may register a client (DCR),
 * but only with an allowed redirect URI, and no code is issued until the owner types
 * the owner password on the consent page.
 */
export class OwnerOAuthProvider implements OAuthServerProvider {
  private store: StoreFile;
  private pending = new Map<string, Pending>();
  private codes = new Map<string, Code>();

  constructor(private readonly opts: OwnerOAuthOptions) {
    try {
      this.store = JSON.parse(readFileSync(opts.storePath, "utf8"));
    } catch {
      this.store = { clients: {}, tokens: {} };
    }
  }

  private save() {
    const t = now();
    for (const [k, v] of Object.entries(this.store.tokens))
      if (v.expiresAt <= t) delete this.store.tokens[k];
    mkdirSync(dirname(this.opts.storePath), { recursive: true });
    const tmp = `${this.opts.storePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.store, null, 2), { mode: 0o600 });
    renameSync(tmp, this.opts.storePath);
  }

  get clientsStore(): OAuthRegisteredClientsStore {
    return {
      getClient: (id) => {
        const fixed = this.opts.staticClients?.find((c) => c.clientId === id);
        if (fixed) {
          return {
            client_id: fixed.clientId,
            client_name: fixed.clientId,
            redirect_uris: fixed.redirectUris,
            token_endpoint_auth_method: "none",
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
          } as OAuthClientInformationFull;
        }
        return this.store.clients[id];
      },
      registerClient: (client) => {
        for (const uri of client.redirect_uris) {
          const fixed =
            this.opts.staticClients?.flatMap((c) => c.redirectUris) ?? [];
          if (
            !this.opts.allowedRedirects.includes(uri) &&
            !fixed.includes(uri) &&
            !isLoopback(uri)
          ) {
            throw new InvalidClientMetadataError(
              `redirect_uri not allowed: ${uri}`,
            );
          }
        }
        const full = {
          client_id: randomUUID(),
          client_id_issued_at: now(),
          ...client,
        } as OAuthClientInformationFull;
        this.store.clients[full.client_id] = full;
        this.save();
        return full;
      },
    };
  }

  async authorize(
    client: OAuthClientInformationFull,
    params: AuthorizationParams,
    res: Response,
  ): Promise<void> {
    const t = now();
    for (const [k, v] of this.pending)
      if (v.expiresAt <= t) this.pending.delete(k);
    const id = secret();
    this.pending.set(id, { client, params, expiresAt: t + PENDING_TTL });
    res
      .status(200)
      .type("html")
      .send(this.loginPage(id, client, params));
  }

  loginPage(
    id: string,
    client: OAuthClientInformationFull,
    params: AuthorizationParams,
    error?: string,
  ): string {
    const app = esc(client.client_name ?? "An MCP client");
    const dest = esc(new URL(params.redirectUri).host);
    // Which server this is, so the person types that server's password (each has its own).
    const resource = new URL(this.opts.resourceUrl);
    const server = esc(
      `${resource.host}${resource.pathname.replace(/\/+$/, "")}`,
    );
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Authorize Weather access</title>
<style>body{font-family:system-ui,sans-serif;max-width:26rem;margin:3rem auto;padding:0 1rem;color:#222}
input,button{font-size:1rem;width:100%;box-sizing:border-box;padding:.7rem;margin:.4rem 0}
button{background:#3a76f0;color:#fff;border:0;border-radius:.4rem}.err{color:#b00}</style></head><body>
<h1>Weather access</h1>
<p><b>${app}</b> wants access to the weather server on <b>${server}</b>. It will return to <b>${dest}</b>.</p>
${error ? `<p class="err">${esc(error)}</p>` : ""}
<form method="post" action="${esc(this.opts.loginPath)}">
<input type="hidden" name="request_id" value="${esc(id)}">
<input type="password" name="password" placeholder="Owner password" autocomplete="current-password" autofocus required>
<button type="submit">Allow</button></form></body></html>`;
  }

  /** Handles the consent form. Returns a redirect URL on success, or HTML to show. */
  completeLogin(
    requestId: string,
    password: string,
  ): { redirect: string } | { status: number; html: string } {
    const p = this.pending.get(requestId);
    if (!p || p.expiresAt <= now()) {
      this.pending.delete(requestId);
      return {
        status: 400,
        html: "<p>This sign-in request expired. Start again from your app.</p>",
      };
    }
    const a = createHash("sha256").update(password).digest();
    const b = createHash("sha256").update(this.opts.ownerPassword).digest();
    if (!timingSafeEqual(a, b)) {
      return {
        status: 401,
        html: this.loginPage(requestId, p.client, p.params, "Wrong password."),
      };
    }
    this.pending.delete(requestId);
    const code = secret();
    this.codes.set(code, {
      clientId: p.client.client_id,
      codeChallenge: p.params.codeChallenge,
      redirectUri: p.params.redirectUri,
      resource: p.params.resource?.href,
      expiresAt: now() + CODE_TTL,
    });
    const url = new URL(p.params.redirectUri);
    url.searchParams.set("code", code);
    if (p.params.state !== undefined)
      url.searchParams.set("state", p.params.state);
    return { redirect: url.href };
  }

  private liveCode(client: OAuthClientInformationFull, code: string): Code {
    const c = this.codes.get(code);
    if (!c || c.expiresAt <= now() || c.clientId !== client.client_id) {
      throw new InvalidGrantError("Invalid or expired authorization code");
    }
    return c;
  }

  async challengeForAuthorizationCode(
    client: OAuthClientInformationFull,
    code: string,
  ): Promise<string> {
    return this.liveCode(client, code).codeChallenge;
  }

  private checkResource(resource?: URL | string) {
    if (
      resource &&
      new URL(String(resource)).href !== new URL(this.opts.resourceUrl).href
    ) {
      throw new InvalidTargetError(`Unknown resource ${resource}`);
    }
  }

  private issue(clientId: string, resource?: string): OAuthTokens {
    const access = secret();
    const refresh = secret();
    const t = now();
    this.store.tokens[hash(access)] = {
      kind: "access",
      clientId,
      expiresAt: t + ACCESS_TTL,
      resource,
    };
    this.store.tokens[hash(refresh)] = {
      kind: "refresh",
      clientId,
      expiresAt: t + REFRESH_TTL,
      resource,
    };
    this.save();
    return {
      access_token: access,
      token_type: "bearer",
      expires_in: ACCESS_TTL,
      refresh_token: refresh,
    };
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    code: string,
    _verifier?: string,
    redirectUri?: string,
    resource?: URL,
  ): Promise<OAuthTokens> {
    const c = this.liveCode(client, code);
    this.codes.delete(code);
    if (redirectUri !== undefined && redirectUri !== c.redirectUri)
      throw new InvalidGrantError("redirect_uri mismatch");
    this.checkResource(resource ?? c.resource);
    return this.issue(client.client_id, resource?.href ?? c.resource);
  }

  async exchangeRefreshToken(
    client: OAuthClientInformationFull,
    refreshToken: string,
    _scopes?: string[],
    resource?: URL,
  ): Promise<OAuthTokens> {
    const key = hash(refreshToken);
    const t = this.store.tokens[key];
    if (
      !t ||
      t.kind !== "refresh" ||
      t.clientId !== client.client_id ||
      t.expiresAt <= now()
    ) {
      throw new InvalidGrantError("Invalid or expired refresh token");
    }
    this.checkResource(resource);
    delete this.store.tokens[key]; // rotate
    return this.issue(client.client_id, t.resource);
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const key = this.opts.apiKeys?.find((k) => k.sha256 === hash(token));
    // The SDK's bearer check needs an expiry; a key itself does not expire, so each
    // request gets one an hour ahead.
    if (key)
      return {
        token,
        clientId: `api-key:${key.name}`,
        scopes: [],
        expiresAt: now() + ACCESS_TTL,
      };
    const t = this.store.tokens[hash(token)];
    if (!t || t.kind !== "access" || t.expiresAt <= now())
      throw new InvalidTokenError("Invalid or expired token");
    return {
      token,
      clientId: t.clientId,
      scopes: [],
      expiresAt: t.expiresAt,
      resource: t.resource ? new URL(t.resource) : undefined,
    };
  }

  async revokeToken(
    client: OAuthClientInformationFull,
    request: OAuthTokenRevocationRequest,
  ): Promise<void> {
    const key = hash(request.token);
    if (this.store.tokens[key]?.clientId === client.client_id) {
      delete this.store.tokens[key];
      this.save();
    }
  }
}
