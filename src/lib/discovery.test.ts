import assert from "node:assert/strict";
import { test } from "node:test";
import registry from "../../data/companies.json" with { type: "json" };
import { activeCompanies, type CompanyRegistryEntry } from "./company-registry.ts";
import { discoveryCandidates } from "./discovery.ts";

const entries = registry as CompanyRegistryEntry[];
const rejected = entries.filter((entry) => entry.rejectionReason !== undefined);

test("discovery does not re-propose the boards dropped in recent refreshes", () => {
  const postings = [
    { company: "Altana", url: "https://jobs.ashbyhq.com/altana/123" },
    { company: "Andercore", url: "https://jobs.ashbyhq.com/Andercore/123" },
    { company: "True Talent Solutions", url: "https://jobs.ashbyhq.com/true-talent-solutions-partners/123" },
    { company: "Clera", url: "https://jobs.ashbyhq.com/Clera/123" },
    { company: "Interplay", url: "https://jobs.ashbyhq.com/interplay/123" },
    { company: "Shield AI", url: "https://jobs.ashbyhq.com/shield/123" },
    { company: "An Eligible Company", url: "https://jobs.ashbyhq.com/eligible-fixture/123" },
  ];

  assert.deepEqual(discoveryCandidates(postings, entries), [
    { ats: "ashby", slug: "eligible-fixture", name: "An Eligible Company" },
  ]);
});

test("previously rejected boards are not proposed even if search returns them again", () => {
  const postings = [
    { company: "Red Cell Partners", url: "https://job-boards.greenhouse.io/redcellpartners/jobs/123" },
    { company: "StackOne Ltd.", url: "https://jobs.ashbyhq.com/StackOne/456" },
    { company: "STR", url: "https://boards.greenhouse.io/systemstechnologyresearch/jobs/789" },
    { company: "CAIS", url: "https://boards.greenhouse.io/embed/job_app?for=CAIS&token=123" },
    { company: "Lyra Technology Group", url: "https://job-boards.greenhouse.io/lyratechgroup/jobs/456" },
    { company: "Arcade", url: "https://jobs.ashbyhq.com/arcade-ai/789" },
    { company: "Forward Financing", url: "https://jobs.ashbyhq.com/Forward%20Financing/123" },
    { company: "Jobgether", url: "https://jobs.lever.co/jobgether/456" },
  ];

  assert.deepEqual(discoveryCandidates(postings, rejected), []);
});

test("rejections match exact board identities, not names or slugs on other ATSs", () => {
  assert.deepEqual(
    discoveryCandidates([
      { company: "Arcade", url: "https://jobs.ashbyhq.com/arcade-ai/123" },
      { company: "Arcade Inc.", url: "https://jobs.ashbyhq.com/arcadeai/123" },
      { company: "Another name for Arcade", url: "https://jobs.ashbyhq.com/ArcadeAI/456" },
      { company: "A Different Arcade", url: "https://jobs.lever.co/arcade-ai/123" },
      { company: "Already Listed", url: "https://jobs.lever.co/listed/123" },
    ], [...rejected, { ats: "lever", slug: "listed", name: "Already Listed" }]),
    [
      { ats: "ashby", slug: "arcadeai", name: "Arcade" },
      { ats: "lever", slug: "arcade-ai", name: "A Different Arcade" },
    ],
  );
});

test("recording a review drop in the registry unlists the board without reopening discovery", () => {
  const listed = { ats: "greenhouse", slug: "listed", name: "Listed" } as const;
  const dropped = { ats: "ashby", slug: "Dropped", name: "Dropped", rejectionReason: "Internal role" } as const;
  const registry = [listed, dropped];

  assert.deepEqual(activeCompanies(registry), [listed]);
  assert.deepEqual(discoveryCandidates([
    { company: "Renamed", url: "https://jobs.ashbyhq.com/dropped/123" },
  ], registry), []);
});

test("a listed company can have another eligible board alongside a rejected board", () => {
  assert.deepEqual(discoveryCandidates([
    { company: "SpaceX", url: "https://job-boards.greenhouse.io/spacex/jobs/123" },
    { company: "SpaceX", url: "https://jobs.ashbyhq.com/spacex/456" },
    { company: "SpaceX", url: "https://job-boards.greenhouse.io/spacexglobal/jobs/789" },
  ], [
    { ats: "greenhouse", slug: "spacex", name: "SpaceX" },
    { ats: "ashby", slug: "spacex", name: "SpaceX", rejectionReason: "Fixture rejection" },
  ]), [
    { ats: "greenhouse", slug: "spacexglobal", name: "SpaceX" },
  ]);
});
