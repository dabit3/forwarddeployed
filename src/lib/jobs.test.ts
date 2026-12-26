import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { resolveApplyUrl, type Company, type Job } from "./ats.ts";
import { TransientError } from "./ats-request.ts";
import * as registry from "./company-registry.ts";
import * as roles from "./roles.ts";
import * as snapshot from "./snapshot.ts";

const compiled = ts.transpileModule(readFileSync(new URL("./jobs.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const companies: Company[] = Array.from({ length: 6 }, (_, i) => ({
  slug: `board-${i}`, name: `Board ${i}`, ats: "greenhouse",
}));
const job: Job = {
  id: "board-0/1", title: "Forward Deployed Engineer", company: "Board 0", companySlug: "board-0",
  location: "", places: [], remote: false, team: null, compensation: null, postedAt: null, url: "https://example.com/1",
};

type MissingContext = (id: string, transient: boolean) => void;

function loadJobs(t: TestContext, entriesByCompany = companies) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1, 8, 17, 42) });
  const boards = new Map<string, (missing: MissingContext) => Job[]>();
  let down = false;
  let boardReads = 0;
  const entries = new Map<string, unknown>();
  const exports = {} as typeof import("./jobs.ts");
  runInNewContext(compiled, {
    exports,
    Date,
    console: { error() {} },
    require(id: string) {
      if (id === "next/cache") return {
        unstable_cache(fn: () => Promise<unknown>, keys: string[]) {
          return async () => {
            const key = keys.join(":");
            if (entries.has(key)) return entries.get(key);
            const value = await fn();
            entries.set(key, value);
            return value;
          };
        },
      };
      if (id === "react") return { cache: (fn: unknown) => fn };
      if (id === "node:crypto") return { createHash: () => ({ update: () => ({ digest: () => "registry" }) }) };
      if (id === "sanitize-html") return {};
      if (id === "../../data/companies.json") return { default: entriesByCompany };
      if (id === "./ats") return {
        async fetchBoard(company: Company, missing: MissingContext) {
          boardReads++;
          const read = boards.get(company.slug);
          if (read) return read(missing);
          if (company.slug === job.companySlug) return [job];
          if (down) throw new TransientError("429");
          return [];
        },
        fetchGreenhouseDescription: async () => undefined,
        resolveApplyUrl,
      };
      if (id === "./ats-request") return { TransientError };
      if (id === "./company-registry") return registry;
      if (id === "./roles") return roles;
      if (id === "./snapshot") return snapshot;
      throw new Error(`Unexpected import: ${id}`);
    },
  });
  return {
    ...exports,
    setDown: (value: boolean) => { down = value; },
    boards,
    boardReads: () => boardReads,
  };
}

test("a rejected catalog is not cached and can rebuild within the same hour", async (t) => {
  const jobs = loadJobs(t);
  jobs.setDown(true);
  await assert.rejects(jobs.getPostings(), snapshot.IncompleteSnapshotError);
  assert.equal(jobs.boardReads(), 6);
  assert.equal((await jobs.getPosting("board-0", "1"))?.job.id, job.id);
  assert.equal(jobs.boardReads(), 12);
  jobs.setDown(false);
  assert.equal((await jobs.getPostings()).length, 1);
  assert.equal((await jobs.getPostings()).length, 1);
  assert.equal(jobs.boardReads(), 18);
});

test("a partial build still uses history even though it cannot be cached", async (t) => {
  const jobs = loadJobs(t);
  assert.equal((await jobs.getPostings()).length, 1);
  t.mock.timers.tick(snapshot.HOUR);
  jobs.setDown(true);
  assert.equal((await jobs.getPostings()).length, 1);
  assert.equal(jobs.boardReads(), 12);
  jobs.setDown(false);
  assert.equal((await jobs.getPostings()).length, 1);
  assert.equal(jobs.boardReads(), 18);
});

test("cached counts keep their snapshot time, not the page read or posting date", async (t) => {
  const jobs = loadJobs(t);
  const posted = { ...job, postedAt: "2025-12-31T00:00:00Z" };
  jobs.boards.set(job.companySlug, () => [posted]);
  await jobs.getPostings();
  t.mock.timers.tick(30 * 60_000);
  const result = await jobs.getRoleSnapshot();
  assert.deepEqual(result.roles, roles.groupRoles([posted]));
  assert.deepEqual(roles.countFreshness(result.freshness, result.roles), {
    iso: "2026-01-01T08:17:42.000Z", label: "Jan 1 2026, 08:17 UTC", note: "", warning: false,
  });
  assert.equal(jobs.boardReads(), companies.length);
});

test("recovered listings are flagged only while present; expired history leaves a coverage gap", async (t) => {
  const jobs = loadJobs(t);
  const initial = await jobs.getRoleSnapshot();
  jobs.boards.set(job.companySlug, () => { throw new TransientError("429"); });
  t.mock.timers.tick(snapshot.HOUR);
  const recovered = await jobs.getRoleSnapshot();
  assert.deepEqual(recovered.roles, initial.roles);
  assert.equal(recovered.freshness.createdAt, initial.freshness.createdAt + snapshot.HOUR);
  assert.equal(roles.countFreshness(recovered.freshness, recovered.roles).note, "Some listings are from earlier checks. Others may be missing.");
  t.mock.timers.tick((snapshot.HISTORY_HOURS - 1) * snapshot.HOUR);
  const expired = await jobs.getRoleSnapshot();
  assert.deepEqual(expired.roles, []);
  assert.equal(roles.countFreshness(expired.freshness, expired.roles).note, "Some checks failed. Roles may be missing.");
  assert.equal(jobs.boardReads(), 3 * companies.length);
});

test("older context follows the matching city of a folded role, not just its primary link", async (t) => {
  const jobs = loadJobs(t);
  const london = { ...job, places: ["London"] };
  const paris = { ...job, id: "board-0/2", places: ["Paris"] };
  jobs.boards.set(job.companySlug, () => [london]);
  await jobs.getRoleSnapshot();
  t.mock.timers.tick(snapshot.HOUR);
  jobs.boards.set(job.companySlug, (missing) => { missing(london.id, true); return [paris]; });
  const { roles: shown, freshness } = await jobs.getRoleSnapshot();
  assert.deepEqual(shown, roles.groupRoles([paris, london]));
  assert.match(roles.countFreshness(freshness, shown).note, /earlier checks/);
  const local = roles.filterRoles(shown, { place: "Paris" });
  assert.equal(roles.countFreshness(freshness, local).note, "Some checks failed. Roles may be missing.");
  assert.equal(jobs.boardReads(), 2 * companies.length);
});

test("404s alone show the share of boards unavailable, not a temporary failure warning", async (t) => {
  const boards = Array.from({ length: 10 }, (_, i) => ({ ...companies[0], slug: `board-${i}`, name: `Board ${i}` }));
  const jobs = loadJobs(t, boards);
  for (const { slug } of boards.slice(1, 8)) jobs.boards.set(slug, () => { throw new Error("404"); });
  const { roles: shown, freshness } = await jobs.getRoleSnapshot();
  const status = roles.countFreshness(freshness, shown);
  assert.deepEqual(shown, roles.groupRoles([job]));
  assert.equal(status.note, "7 of 10 job boards unavailable");
  assert.equal(status.warning, false);
  assert.equal(roles.countFreshness(freshness, shown, job.companySlug).note, "");
  assert.equal(jobs.boardReads(), boards.length);
});

test("a failed second board affects its company filter but not other companies", async (t) => {
  const boards = [...companies, { ...companies[0], slug: "second" }];
  const jobs = loadJobs(t, boards);
  jobs.boards.set("second", () => { throw new Error("404"); });
  const { roles: shown, freshness } = await jobs.getRoleSnapshot();
  assert.deepEqual(shown, roles.groupRoles([job]));
  assert.equal(roles.countFreshness(freshness, shown, job.companySlug).note, "1 job board unavailable");
  assert.equal(roles.countFreshness(freshness, [], "board-1").note, "");
  assert.equal(jobs.boardReads(), boards.length);
});

test("404s, incomplete context and empty fallbacks are not fresh empty boards or reused listings", async (t) => {
  const jobs = loadJobs(t);
  await jobs.getRoleSnapshot();
  t.mock.timers.tick(snapshot.HOUR);
  jobs.boards.set(job.companySlug, () => { throw new Error("404"); });
  jobs.boards.set("board-1", (missing) => { missing("board-1/1", false); return []; });
  jobs.boards.set("board-2", (missing) => { missing("board-2/1", true); return []; });
  jobs.boards.set("board-3", () => { throw new TransientError("503"); });
  const { roles: shown, freshness } = await jobs.getRoleSnapshot();
  assert.deepEqual(shown, []);
  assert.deepEqual([...freshness.unavailableBoards], ["board-0"]);
  assert.deepEqual([...freshness.incompleteCompanies], ["board-1", "board-2", "board-3"]);
  assert.equal(roles.countFreshness(freshness, shown).warning, true);
  assert.match(roles.countFreshness(freshness, shown).note, /may be missing/);
  assert.equal(freshness.olderPostings.length, 0);
  assert.equal(jobs.boardReads(), 2 * companies.length);
});
