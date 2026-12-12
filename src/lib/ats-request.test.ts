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
  calls.mock.mockImplementation(async () => new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
  await assert.rejects(fetchBoard(company), /429/);
  await assert.rejects(fetchGreenhouseDescription(company, "2"), TransientError);
  assert.equal(calls.mock.callCount(), 2);
});
