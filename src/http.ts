import { webcrypto } from "node:crypto";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { authorizationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { metadataHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/metadata.js";
import { clientRegistrationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/register.js";
import { revocationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/revoke.js";
import { tokenHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/token.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type {
  OAuthMetadata,
  OAuthProtectedResourceMetadata,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { type ApiKey, OwnerOAuthProvider, type StaticClient } from "./oauth.js";
import { createServer, describeSources } from "./server.js";
import type { Services } from "./context.js";

// Node 18 has no global crypto; the SDK's HTTP transport calls crypto.randomUUID().
if (!globalThis.crypto) (globalThis as { crypto?: unknown }).crypto = webcrypto;

export interface HttpOptions {
  /** Public URL of the MCP endpoint, e.g. https://example.com/mcp/weather. OAuth routes live under it. */
  publicUrl: string;
  ownerPassword: string;
  storePath: string;
  allowedRedirects: string[];
  staticClients?: StaticClient[];
  apiKeys?: ApiKey[];
}

/**
 * Remote (Streamable HTTP) MCP server with its own single-user OAuth server, laid out so
 * it can share a hostname with other services behind a reverse proxy:
 *
 *   {base}                                               MCP endpoint (bearer token)
 *   {base}/authorize, /token, /register, /revoke, /login OAuth endpoints
 *   /.well-known/oauth-protected-resource{basePath}      RFC 9728 metadata
 *   /.well-known/oauth-authorization-server{basePath}    RFC 8414 metadata (path-inserted)
 */
export function createHttpApp(services: Services, opts: HttpOptions) {
  const base = new URL(opts.publicUrl.replace(/\/+$/, ""));
  const basePath = base.pathname === "/" ? "" : base.pathname;
  const issuer = base.href.replace(/\/+$/, "");
  const mcpUrl = issuer;
  const at = (p: string) => `${issuer}${p}`;

  const provider = new OwnerOAuthProvider({
    storePath: opts.storePath,
    ownerPassword: opts.ownerPassword,
    resourceUrl: mcpUrl,
    loginPath: `${basePath}/login`,
    allowedRedirects: opts.allowedRedirects,
    staticClients: opts.staticClients,
    apiKeys: opts.apiKeys,
  });

  const asMetadata: OAuthMetadata = {
    issuer,
    authorization_endpoint: at("/authorize"),
    token_endpoint: at("/token"),
    registration_endpoint: at("/register"),
    revocation_endpoint: at("/revoke"),
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["client_secret_post", "none"],
    revocation_endpoint_auth_methods_supported: ["client_secret_post"],
  };
  const prMetadata: OAuthProtectedResourceMetadata = {
    resource: mcpUrl,
    authorization_servers: [issuer],
    resource_name: "Weather",
  };
  const prmPath = `/.well-known/oauth-protected-resource${basePath}`;

  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  app.use(prmPath, metadataHandler(prMetadata));
  app.use(
    `/.well-known/oauth-authorization-server${basePath}`,
    metadataHandler(asMetadata),
  );
  app.use(
    `${basePath}/.well-known/oauth-authorization-server`,
    metadataHandler(asMetadata),
  );

  app.use(`${basePath}/authorize`, authorizationHandler({ provider }));
  app.use(`${basePath}/token`, tokenHandler({ provider }));
  app.use(
    `${basePath}/register`,
    clientRegistrationHandler({ clientsStore: provider.clientsStore }),
  );
  app.use(`${basePath}/revoke`, revocationHandler({ provider }));

  app.post(
    `${basePath}/login`,
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 10,
      standardHeaders: true,
      legacyHeaders: false,
    }),
    express.urlencoded({ extended: false, limit: "4kb" }),
    (req, res) => {
      const result = provider.completeLogin(
        String(req.body?.request_id ?? ""),
        String(req.body?.password ?? ""),
      );
      if ("redirect" in result) res.redirect(302, result.redirect);
      else res.status(result.status).type("html").send(result.html);
    },
  );

  app.get(["/healthz", `${basePath}/healthz`], (_req, res) => {
    res.json({ ok: true, sources: describeSources(services) });
  });

  const auth = requireBearerAuth({
    verifier: provider,
    resourceMetadataUrl: `${base.origin}${prmPath}`,
  });
  app.post(
    basePath || "/",
    auth,
    express.json({ limit: "1mb" }),
    async (req, res) => {
      // Stateless: a fresh server and transport per request.
      const server = createServer(services);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } catch (err) {
        console.error("MCP request failed:", err);
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: "2.0",
            error: { code: -32603, message: "Internal error" },
            id: null,
          });
        }
      }
    },
  );
  app.all(basePath || "/", auth, (_req, res) => {
    res
      .set("Allow", "POST")
      .status(405)
      .json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed" },
        id: null,
      });
  });

  return { app, provider, mcpUrl };
}
