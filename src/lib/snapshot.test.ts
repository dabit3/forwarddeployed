import { test } from "node:test";
import assert from "node:assert/strict";
import type { Job } from "./ats.ts";
import { assertSnapshotCoverage, boardForPosting, HISTORY_HOURS, HOUR, IncompleteSnapshotError, recoverBoards, type Board, type Snapshot } from "./snapshot.ts";

const now = Date.UTC(2026, 0, 1);
const job = (id: string) => ({ id } as Job);
const failed = { jobs: [], unavailable: true };

test("a new posting can recover mid-hour without refreshing healthy or recovered hits", async () => {
  const old = { jobs: [job("acme/1")] };
  const fresh = { jobs: [...old.jobs, job("acme/2")] };
  const noRefresh = async () => assert.fail("unexpected refresh");
  assert.equal(await boardForPosting("acme/2", old, failed, async () => fresh), fresh.jobs);
  assert.equal(await boardForPosting("acme/1", old, failed, noRefresh), old.jobs);
  assert.equal(await boardForPosting("acme/2", old, old, noRefresh), old.jobs);
  const partial = { ...old, missingContext: ["acme/2"] };
  await assert.rejects(boardForPosting("acme/2", partial, partial, async () => failed), /temporarily unavailable/);
});

test("a missing hour and repeated failures do not overwrite good data or revive closed jobs", async () => {
  const current = { createdAt: now, boards: {
    acme: failed, closed: failed, fresh: { jobs: [job("fresh/1")] }, empty: { jobs: [] },
  } };
  const calls: number[] = [];
  const boards = await recoverBoards(current, async (ago) => {
    calls.push(ago);
    if (ago === 1) return null;
    return { createdAt: now - ago * HOUR, boards: {
      acme: ago === 2 ? failed : { jobs: [job("acme/1")] },
      closed: { jobs: ago === 2 ? [] : [job("closed/1")] },
      fresh: { jobs: [] }, empty: { jobs: [job("empty/1")] },
    } };
  }, now);
  assert.deepEqual(calls, [1, 2, 3]);
  assert.deepEqual(Object.values(boards).flatMap((b) => b.jobs), [job("acme/1"), job("fresh/1")]);
  assert.deepEqual(current.boards.acme, failed);
});

test("age is measured from the original snapshot; cold or expired failures stay unavailable", async () => {
  const current = { createdAt: now, boards: { acme: failed } };
  const expired = { createdAt: now - HISTORY_HOURS * HOUR, boards: { acme: { jobs: [job("acme/1")] } } };
  assert.deepEqual(await recoverBoards(current, async () => expired, now), current.boards);
  assert.deepEqual(await recoverBoards(current, async () => null, now), current.boards);
});

test("recover only the affected context lookups, not unrelated or removed postings", async () => {
  const current: Snapshot = { createdAt: now, boards: {
    acme: { jobs: [job("acme/new")], missingContext: ["acme/1", "acme/2"] },
  } };
  const boards = await recoverBoards(current, async (ago) => ({
    createdAt: now - ago * HOUR,
    boards: { acme: ago === 1
      ? { jobs: [job("acme/1"), job("acme/removed")], missingContext: ["acme/2"] }
      : { jobs: [job("acme/1"), job("acme/2")] } },
  }), now);
  assert.deepEqual(boards.acme.jobs, [job("acme/new"), job("acme/1"), job("acme/2")]);
});

test("a healthy snapshot needs no history reads", async () => {
  const current = { createdAt: now, boards: { acme: { jobs: [] } } };
  assert.deepEqual(await recoverBoards(current, async () => assert.fail("unexpected read")), current.boards);
});

function snapshotBoards(total: number, unavailable: number): Record<string, Board> {
  return Object.fromEntries(Array.from({ length: total }, (_, i) => [
    `board-${i}`, i < unavailable ? failed : { jobs: [] },
  ]));
}

test("snapshot coverage rejects mass failures but allows isolated failures and authoritative empty boards", () => {
  const snapshot = (boards: Record<string, Board>) => ({ createdAt: now, boards });
  assert.doesNotThrow(() => assertSnapshotCoverage(snapshot({})));
  assert.doesNotThrow(() => assertSnapshotCoverage(snapshot(snapshotBoards(100, 1))));
  assert.doesNotThrow(() => assertSnapshotCoverage(snapshot(snapshotBoards(100, 4))));
  assert.doesNotThrow(() => assertSnapshotCoverage(snapshot(snapshotBoards(623, 24))));
  assert.throws(() => assertSnapshotCoverage(snapshot(snapshotBoards(100, 5))), /5 of 100 boards/);
  const incomplete = snapshot(snapshotBoards(623, 25));
  assert.throws(() => assertSnapshotCoverage(incomplete), (error) =>
    error instanceof IncompleteSnapshotError && error.snapshot === incomplete && /25 of 623 boards/.test(error.message));
});

test("snapshot coverage is checked after history recovers unavailable boards", async () => {
  const current = { createdAt: now, boards: snapshotBoards(100, 10) };
  const previous = { createdAt: now - HOUR, boards: snapshotBoards(100, 1) };
  assertSnapshotCoverage({ ...current, boards: await recoverBoards(current, async () => previous, now) });
  const unrecovered = await recoverBoards(current, async () => null, now);
  assert.throws(() => assertSnapshotCoverage({ ...current, boards: unrecovered }), /10 of 100 boards/);
});
