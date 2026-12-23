import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchBoard, fetchGreenhouseDescription } from "./ats.ts";
import { TransientError } from "./ats-request.ts";

const company = { ats: "greenhouse", slug: "acme", name: "Acme" } as const;
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("Greenhouse limits board and description requests together, not other providers", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0, 1) });
  const calls = t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [] }));
  const batch = Promise.all([
    fetchBoard(company),
    ...Array.from({ length: 4 }, (_, i) => fetchGreenhouseDescription(company, String(i))),
  ]);
  await flush();
  assert.equal(calls.mock.callCount(), 4);
  await fetchBoard({ ...company, ats: "ashby" });
  assert.equal(calls.mock.callCount(), 5);
  t.mock.timers.tick(400);
  await batch;
  assert.equal(calls.mock.callCount(), 6);
});

test("429 pauses all Greenhouse traffic, honors seconds and HTTP dates, and stops after two retries", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0, 2) });
  const start = Date.now();
  const calls: number[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(Date.now() - start);
    if (url.endsWith("/1")) return Response.json({ content: "OK" });
    const delay = calls.length === 1 ? "2" : new Date(start + 5000).toUTCString();
    return new Response(null, { status: 429, headers: { "Retry-After": delay } });
  });
  const board = assert.rejects(fetchBoard(company), TransientError);
  await flush();
  const detail = fetchGreenhouseDescription(company, "1");
  t.mock.timers.tick(1999);
  await flush();
  assert.deepEqual(calls, [0]);
  t.mock.timers.tick(1);
  await flush();
  t.mock.timers.tick(3000);
  await board;
  assert.equal(await detail, "OK");
  assert.deepEqual(calls, [0, 2000, 2000, 5000]);
});

test("permanent errors are not retried and long cooldowns fail fast without retrying early", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0, 3) });
  const calls = t.mock.method(globalThis, "fetch", async () => new Response(null, {
    status: 404,
  }));
  await assert.rejects(fetchBoard(company), /404/);
  calls.mock.mockImplementation(async () => new Response(null, { status: 429, headers: { "Retry-After": "120" } }));
  await assert.rejects(fetchBoard(company), /429/);
  await assert.rejects(fetchGreenhouseDescription(company, "2"), TransientError);
  assert.equal(calls.mock.callCount(), 2);
});

test("queued Greenhouse requests resume together after a bounded Retry-After longer than ten seconds", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0, 4) });
  const start = Date.now();
  const calls: number[] = [];
  t.mock.method(globalThis, "fetch", async () => {
    calls.push(Date.now() - start);
    return calls.length === 1
      ? new Response(null, { status: 429, headers: { "Retry-After": "60" } })
      : Response.json({ jobs: [] });
  });
  const first = fetchBoard(company);
  await flush();
  const queued = Array.from({ length: 6 }, (_, i) => fetchBoard({ ...company, slug: `board-${i}` }));
  await flush();
  t.mock.timers.tick(59_999);
  await flush();
  assert.deepEqual(calls, [0]);
  t.mock.timers.tick(1);
  await flush();
  t.mock.timers.tick(400);
  assert.deepEqual(await Promise.all([first, ...queued]), Array.from({ length: 7 }, () => []));
  assert.deepEqual(calls, [0, 60_000, 60_000, 60_000, 60_000, 60_400, 60_400, 60_400]);
});

test("a 429 without Retry-After pauses queued requests for the backoff before retrying", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0, 5) });
  const calls = t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [] }));
  calls.mock.mockImplementationOnce(async () => new Response(null, { status: 429 }));
  const first = fetchBoard(company);
  await flush();
  const queued = fetchGreenhouseDescription(company, "1");
  await flush();
  t.mock.timers.tick(499);
  await flush();
  assert.equal(calls.mock.callCount(), 1);
  t.mock.timers.tick(1);
  assert.deepEqual(await first, []);
  assert.equal(await queued, undefined);
  assert.equal(calls.mock.callCount(), 3);
});

test("consecutive 429s share a finite cooldown budget instead of restarting it", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0, 6) });
  const calls = t.mock.method(globalThis, "fetch", async () =>
    new Response(null, { status: 429, headers: { "Retry-After": "40" } }));
  const first = assert.rejects(fetchBoard(company), /429/);
  await flush();
  // This slot is occupied until the first shared pause elapses.
  const queued = assert.rejects(fetchBoard({ ...company, slug: "queued" }), TransientError);
  await flush();
  t.mock.timers.tick(40_000);
  await Promise.all([first, queued]);
  assert.equal(calls.mock.callCount(), 3);
  await assert.rejects(fetchBoard(company), /cooldown exceeds wait budget/);
  assert.equal(calls.mock.callCount(), 3);
});
