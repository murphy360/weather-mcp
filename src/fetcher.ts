/** The one way the sources reach the network: a timeout, a user agent, and a small cache. */

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export class SourceError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

interface Entry {
  at: number;
  body: string;
}

/** A body with when it was fetched. stale: the service failed and this is an older cached copy. */
export interface Fetched {
  body: string | null;
  fetchedAt: Date;
  stale: boolean;
}

export interface FetcherOptions {
  fetchFn?: FetchFn;
  /** How long a cached answer stays fresh, unless a call says otherwise. */
  ttlMs?: number;
  maxEntries?: number;
  timeoutMs?: number;
  /** How long to wait before trying a 429 again, when the service does not say. Tests set 0. */
  retryWaitMs?: number;
  /** NWS asks every client for a User-Agent that names the application. */
  userAgent?: string;
}

/** A 429 ("too many requests") is tried again this many times before it becomes an error. */
const RETRIES_ON_429 = 2;
/** The longest Retry-After this fetcher waits for: a tool call should not hang on a busy service. */
const MAX_RETRY_WAIT_MS = 5_000;

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** How long a 429 asks us to wait: Retry-After in seconds, else the fallback, never more than the cap. */
function retryWait(res: Response, fallbackMs: number): number {
  const secs = Number(res.headers.get("retry-after"));
  const ms = Number.isFinite(secs) && secs > 0 ? secs * 1000 : fallbackMs;
  return Math.min(ms, MAX_RETRY_WAIT_MS);
}

export interface FetchInit {
  headers?: Record<string, string>;
  /** How long this answer stays fresh, in place of the fetcher's default. */
  ttlMs?: number;
  /**
   * When the service fails (it did not answer, or answered 5xx), an older cached answer up to this old is used
   * instead, marked stale. NWS's forecast endpoint often answers 503 for a few minutes.
   */
  staleOkMs?: number;
  /** A POST body: sent as a form when it is URLSearchParams, else as JSON. POSTs are never cached. */
  body?: unknown;
  /** Cache under this key instead of the URL, when a header such as the language changes the answer. */
  cacheKey?: string;
}

/** A POST body and its Content-Type: a form for URLSearchParams, else JSON. Nothing for a GET. */
function encode(body: unknown): { body?: string; type?: string } {
  if (body === undefined) return {};
  return body instanceof URLSearchParams
    ? { body: String(body), type: "application/x-www-form-urlencoded" }
    : { body: JSON.stringify(body), type: "application/json" };
}

export class Fetcher {
  private readonly fetchFn: FetchFn;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly timeoutMs: number;
  private readonly retryWaitMs: number;
  private readonly userAgent: string;
  private readonly cache = new Map<string, Entry>();

  constructor(opts: FetcherOptions = {}) {
    this.fetchFn = opts.fetchFn ?? ((url, init) => fetch(url, init));
    this.ttlMs = opts.ttlMs ?? 10 * 60 * 1000;
    this.maxEntries = opts.maxEntries ?? 500;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.retryWaitMs = opts.retryWaitMs ?? 1_000;
    this.userAgent = opts.userAgent ?? "weather-mcp";
  }

  /** GET or POST, returning the body text. A 404 returns null: "nothing found" is an answer, not an error. */
  async text(url: string, init: FetchInit = {}): Promise<string | null> {
    return (await this.get(url, init)).body;
  }

  /** Like text(), and says when the body was fetched and whether it is a stale copy. */
  async get(url: string, init: FetchInit = {}): Promise<Fetched> {
    const method = init.body === undefined ? "GET" : "POST";
    const key = method === "GET" ? (init.cacheKey ?? url) : undefined;
    const hit = key ? this.cache.get(key) : undefined;
    const ttl = init.ttlMs ?? this.ttlMs;
    if (hit && Date.now() - hit.at < ttl) return fetched(hit, false);
    try {
      const body = await this.fetchBody(url, method, init);
      if (key && body !== null) this.remember(key, body);
      return { body, fetchedAt: new Date(), stale: false };
    } catch (err) {
      if (hit && staleUsable(err, hit, init.staleOkMs))
        return fetched(hit, true);
      throw err;
    }
  }

  private async fetchBody(
    url: string,
    method: string,
    init: FetchInit,
  ): Promise<string | null> {
    const headers: Record<string, string> = {
      "User-Agent": this.userAgent,
      ...init.headers,
    };
    const sent = encode(init.body);
    if (sent.type) headers["Content-Type"] = sent.type;
    const send = { method, headers, body: sent.body };
    let res = await this.send(url, send);
    for (let i = 1; res.status === 429 && i <= RETRIES_ON_429; i++) {
      await pause(retryWait(res, this.retryWaitMs * i));
      res = await this.send(url, send);
    }
    if (res.status === 404) return null;
    const body = await res.text();
    if (!res.ok) {
      throw new SourceError(
        `${new URL(url).host} answered ${res.status}: ${body.slice(0, 200)}`,
        res.status,
      );
    }
    return body;
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchFn(url, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      throw new SourceError(`${new URL(url).host} did not answer: ${why}`);
    }
  }

  async json(url: string, init: FetchInit = {}): Promise<unknown> {
    const body = await this.text(url, init);
    if (body === null) return null;
    try {
      return JSON.parse(body);
    } catch {
      throw new SourceError(
        `${new URL(url).host} sent something that is not JSON.`,
      );
    }
  }

  private remember(key: string, body: string) {
    this.cache.delete(key);
    this.cache.set(key, { at: Date.now(), body });
    while (this.cache.size > this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}

const fetched = (e: Entry, stale: boolean): Fetched => ({
  body: e.body,
  fetchedAt: new Date(e.at),
  stale,
});

/** A failed fetch may fall back to a cached copy: only when the service failed (no answer or 5xx), not when it
 * refused (4xx), and only when the copy is young enough. */
function staleUsable(err: unknown, hit: Entry, staleOkMs?: number): boolean {
  if (staleOkMs === undefined || Date.now() - hit.at >= staleOkMs) return false;
  if (!(err instanceof SourceError)) return false;
  return err.status === undefined || err.status >= 500;
}
