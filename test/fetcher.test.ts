import assert from "node:assert/strict";
import { test } from "node:test";
import { Fetcher, SourceError } from "../src/fetcher.js";

/** A made-up service that answers each status in turn, then 200 "ok". */
function service(statuses: number[], retryAfter?: string) {
  const calls: string[] = [];
  const fetchFn = async (url: string) => {
    calls.push(url);
    const status = statuses.shift() ?? 200;
    const headers = retryAfter ? { "Retry-After": retryAfter } : undefined;
    return new Response(status === 200 ? "ok" : "slow down", {
      status,
      headers,
    });
  };
  return { calls, fetcher: new Fetcher({ fetchFn, retryWaitMs: 0 }) };
}

test("a 429 is tried again, and the answer that follows is used", async () => {
  const { calls, fetcher } = service([429, 429]);
  assert.equal(await fetcher.text("https://example.test/a"), "ok");
  assert.equal(calls.length, 3);
});

test("a 429 that keeps coming becomes a readable error", async () => {
  const { calls, fetcher } = service([429, 429, 429]);
  await assert.rejects(
    fetcher.text("https://example.test/b"),
    (err: unknown) =>
      err instanceof SourceError &&
      err.status === 429 &&
      /example\.test answered 429/.test(err.message),
  );
  assert.equal(calls.length, 3);
});

test("other errors are not tried again", async () => {
  const { calls, fetcher } = service([500]);
  await assert.rejects(fetcher.text("https://example.test/c"), SourceError);
  assert.equal(calls.length, 1);
});

test("Retry-After is followed, up to a cap", async () => {
  const { calls, fetcher } = service([429], "0.01");
  const started = Date.now();
  assert.equal(await fetcher.text("https://example.test/d"), "ok");
  assert.equal(calls.length, 2);
  assert.ok(Date.now() - started < 5_000);
});
