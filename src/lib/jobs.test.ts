import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import sanitizeHtml from "sanitize-html";
import ts from "typescript";
import { resolveApplyUrl, type Company, type Job } from "./ats.ts";
import { TransientError } from "./ats-request.ts";
import * as registry from "./company-registry.ts";
import { travelExpectation } from "./posting.ts";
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

function loadJobs(description?: string) {
  const hour = 500_000;
  let now = hour * snapshot.HOUR;
  let down = false;
  let boardReads = 0;
  const entries = new Map<string, unknown>();
  const exports = {} as typeof import("./jobs.ts");
  runInNewContext(compiled, {
    exports,
    Date: { now: () => now },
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
      if (id === "sanitize-html") return { default: sanitizeHtml };
      if (id === "../../data/companies.json") return { default: companies };
      if (id === "./ats") return {
        async fetchBoard(company: Company) {
          boardReads++;
          if (company.slug === job.companySlug) return [job];
          if (down) throw new TransientError("429");
          return [];
        },
        fetchGreenhouseDescription: async () => description,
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
    nextHour: () => { now += snapshot.HOUR; },
    boardReads: () => boardReads,
  };
}

test("sanitizing heading levels keeps nested travel in a sample assignment out of the role", async () => {
  for (const [section, subheading] of [["h1", "h2"], ["h2", "h3"], ["h4", "h5"], ["h5", "h6"]]) {
    const sample = `<${section} data-source-level="6">Sample assignment</${section}>` +
      `<${subheading} data-source-level="1">Work Arrangement</${subheading}><p>Travel: 25%</p>`;
    const role = `<${section}>Required qualifications</${section}><p>Travel: 10%</p>`;
    const example = await loadJobs(sample).getPosting("board-0", "1");
    assert.ok(example);
    assert.match(example.html, /Travel: 25%/);
    assert.equal(travelExpectation(example.html), null, sample);
    const posting = await loadJobs(sample + role).getPosting("board-0", "1");
    assert.ok(posting);
    assert.equal(travelExpectation(posting.html), "Travel: 10%", sample);
  }
});

test("a rejected catalog is not cached and can rebuild within the same hour", async () => {
  const jobs = loadJobs();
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

test("a partial build still uses history even though it cannot be cached", async () => {
  const jobs = loadJobs();
  assert.equal((await jobs.getPostings()).length, 1);
  jobs.nextHour();
  jobs.setDown(true);
  assert.equal((await jobs.getPostings()).length, 1);
  assert.equal(jobs.boardReads(), 12);
  jobs.setDown(false);
  assert.equal((await jobs.getPostings()).length, 1);
  assert.equal(jobs.boardReads(), 18);
});
