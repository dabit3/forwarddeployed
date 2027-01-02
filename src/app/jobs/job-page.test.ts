import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import type { Metadata } from "next";
import { fetchBoard, type Job } from "../../lib/ats.ts";
import * as posting from "../../lib/posting.ts";
import * as roles from "../../lib/roles.ts";
import { SITE_URL } from "../../lib/site.ts";
import * as snapshot from "../../lib/snapshot.ts";

const require = createRequire(import.meta.url);
const source = readFileSync(new URL("./[company]/[id]/page.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const params = Promise.resolve({ company: "acme", id: "123" });
const munich: Job = {
  id: "acme/123", companySlug: "acme", title: "Forward Deployed Engineer", company: "Acme",
  location: "Munich, Germany", places: ["Munich", "Germany"], remote: false, workplace: "Hybrid",
  postedAt: "2025-11-01T09:00:00Z", firstPublishedAt: "2025-11-01T09:00:00Z",
  team: null, compensation: "€100K", url: "https://example.com/munich",
};
const india: Job = {
  ...munich, id: "acme/in+1", location: "Remote - India", places: ["Remote", "India"], remote: true,
  workplace: "Remote", postedAt: "2025-10-01", firstPublishedAt: "2025-10-01",
  compensation: "₹5M", url: "https://example.com/india",
};
const detail = { job: munich, html: "<p>Munich team</p>", siblings: [] };

function loadPage(getPosting: (company: string, id: string) => Promise<unknown>, getRoles = async () => []) {
  const notFoundError = new Error("NEXT_NOT_FOUND");
  let notFoundCalls = 0;
  const exports: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  runInNewContext(compiled, {
    exports,
    require(id: string) {
      if (id === "react/jsx-runtime") return require(id);
      if (id === "next/navigation") return { notFound() { notFoundCalls++; throw notFoundError; } };
      if (id === "@/lib/jobs") return { getPosting, getRoles, companies: [] };
      if (id === "@/lib/roles") return roles;
      if (id === "@/lib/posting") return posting;
      if (id === "@/lib/snapshot") return snapshot;
      if (id === "@/components/Sidebar") return { default: () => require("react").createElement("nav") };
      if (id === "next/link") return require(id);
      if (id === "@/components/Footer") return { default: () => null };
      throw new Error(`Unexpected import: ${id}`);
    },
  });
  return { page: exports.default, metadata: exports.generateMetadata, notFoundError, notFoundCalls: () => notFoundCalls };
}

test("job page propagates board errors instead of rendering notFound", async () => {
  const error = new Error("503 ATS unavailable");
  const route = loadPage(async () => { throw error; });
  await assert.rejects(route.page({ params }), (actual) => actual === error);
  assert.equal(route.notFoundCalls(), 0);
});

test("job metadata propagates board errors instead of returning a generic title", async () => {
  const error = new Error("ATS timeout");
  const route = loadPage(async () => { throw error; });
  await assert.rejects(route.metadata({ params }), (actual) => actual === error);
  assert.equal(route.notFoundCalls(), 0);
});

test("job page renders notFound for an absent job or unknown company", async () => {
  const route = loadPage(async () => null);
  await assert.rejects(route.page({ params }), (actual) => actual === route.notFoundError);
  assert.equal(route.notFoundCalls(), 1);
});

test("job page and metadata render a successfully fetched posting", async () => {
  const route = loadPage(async () => detail);
  assert.ok(await route.page({ params }));
  const metadata = await route.metadata({ params }) as { title: string };
  assert.equal(metadata.title, "Forward Deployed Engineer at Acme · Forward Deployed");
  assert.equal(route.notFoundCalls(), 0);
});

test("healthy posting renders without catalog counts during an unrelated snapshot failure", async () => {
  const err = new snapshot.IncompleteSnapshotError({ createdAt: 0, boards: {} }, 25, 100);
  const route = loadPage(async () => detail, async () => { throw err; });
  const markup = renderToStaticMarkup(await route.page({ params }) as React.ReactNode);
  assert.match(markup, /Munich team/);
  assert.doesNotMatch(markup, /<nav/);
  assert.equal(route.notFoundCalls(), 0);
});

test("job page starts with a skip link to focusable job details", async () => {
  const route = loadPage(async () => detail);
  const markup = renderToStaticMarkup(await route.page({ params }) as React.ReactNode);
  assert.match(markup, /^<a href="#job-details" class="skip-link">Skip to job details<\/a>/);
  assert.match(markup, /<article id="job-details" role="main" tabindex="-1">/);
  assert.doesNotMatch(markup, /Choose location/);
});

test("metadata keeps the generic title for a genuinely absent posting", async () => {
  const route = loadPage(async () => null);
  const metadata = await route.metadata({ params }) as Metadata;
  assert.equal(metadata.title, "Forward Deployed");
  assert.equal(metadata.alternates, undefined);
});

test("the picker precedes Apply and uses the filtered posting's pay, travel, description and application", async () => {
  const grouped = roles.groupRoles([munich, india]);
  const [filtered] = roles.filterRoles(grouped, { place: "India" });
  assert.equal(grouped[0].href, "/jobs/acme/123");
  assert.equal(filtered.href, "/jobs/acme/in%2B1");
  const html = "<p>Munich team</p><p>Travel up to <b>50%</b> is required.</p>";
  const route = loadPage(async (company, id) => {
    if (`${company}/${id}` === munich.id) return { ...detail, html, siblings: [india] };
    if (`${company}/${id}` === india.id) {
      return {
        job: india, siblings: [{ ...munich, descriptionHtml: html }],
        html: "<p>India team. This role is fully remote in India.</p>",
      };
    }
    return null;
  });
  const markup = renderToStaticMarkup(await route.page({ params }) as React.ReactNode);
  assert.match(markup, /aria-current="page">Munich, Germany/);
  assert.match(markup, /href="\/jobs\/acme\/in%2B1">Remote - India<\/a>.*€100K.*class="apply".*example.com\/munich.*Munich team/);
  assert.match(markup, /<span>Travel<\/span><q>Travel up to 50% is required\.<\/q><\/li><\/ul><p class="apply"/);
  assert.ok(markup.includes(html));

  const remoteParams = Promise.resolve({ company: "acme", id: filtered.href.split("/").pop() });
  const selected = renderToStaticMarkup(await route.page({ params: remoteParams }) as React.ReactNode);
  assert.match(selected, /aria-current="page">Remote - India.*href="\/jobs\/acme\/123".*₹5M.*example.com\/india.*India team/);
  assert.doesNotMatch(selected, /€100K|example.com\/munich|Munich team|Travel|50%/);
  const json = JSON.parse(selected.match(/<script type="application\/ld\+json">(.+?)<\/script>/)![1]);
  assert.equal(json.jobLocationType, "TELECOMMUTE");
  assert.equal(json.applicantLocationRequirements.name, "India");
  assert.equal(json.url, SITE_URL + filtered.href);
  assert.equal(json.jobLocation, undefined);
});

test("travel quotes the requirement, not an example, and keeps the employer's qualifiers", () => {
  const example = "<p>You might spend a week traveling to support a customer integration.</p>";
  const terms = "approximately 15% of the time for field testing and customer integrations.";
  assert.equal(posting.travelExpectation(example), null);
  assert.equal(posting.travelExpectation(
    example + "<h3>What You'll Do</h3><p>Collaborate across teams.<br/><br/>Travel expected " + terms +
    "</p><ul><li>Willingness to travel " + terms + "</li></ul>",
  ), "Travel expected " + terms);
  assert.equal(posting.travelExpectation(
    "<li>Willing to travel once every <strong>4&#45;8&nbsp;weeks</strong> to see customers (as needed)</li>",
  ), "Willing to travel once every 4-8 weeks to see customers (as needed)");
  assert.equal(posting.travelExpectation("<p>We offer relocation assistance. Travel up to 50% is required.</p>"),
    "Travel up to 50% is required.");
  for (const statement of [
    "Ability to travel 25 – 75% required. Varies by location and team.",
    "You must be willing to travel 2 days per month.",
    "Travel: up to 20%",
    "This role requires 10-20% travel.",
    "No travel is required.",
  ]) assert.equal(posting.travelExpectation(statement), statement);
});

test("travel stays hidden for examples, benefits, ambiguous numbers and missing or conflicting terms", () => {
  for (const html of [
    "", "<p>100% remote</p>", "<p>Travel may be needed.</p>",
    "<p>For example, you will travel 25% of the time.</p>",
    "<h3>Sample week</h3><ul><li>You will travel 25% of the time.</li></ul>",
    "<h3>A week in the life</h3><li>You will travel 2 days per week.</li>",
    "<p>For example:</p><p>Travel up to 25% is required.</p>",
    "<p>Here is an example.</p><p>Travel up to 25% is required.</p>",
    "<p>e.g.</p><p>Travel up to 25% is required.</p>",
    "<blockquote>Travel: up to 25%</blockquote>",
    "<h3>Benefits</h3><p>Travel: 100%</p>",
    "<h3>Benefits</h3><h4>Travel</h4><p>Travel: 100%</p>",
    "<h3>Rewards and allowances</h3><p>Travel: 100%</p>",
    "<li>Travel: 100% of eligible expenses reimbursed.</li>",
    "<li>Travel: up to 50% for family members</li>",
    "<p>Travel insurance. 100% of premiums paid.</p>",
    "<p>Willing to travel</p><p>25% bonus</p>",
    "<p>Travel: 25% preferred, not required.</p>",
    "<p>In another role. Travel expected up to 20%.</p>",
    "<p>Travel up to 50% is required. This is optional for remote roles.</p>",
    "<p>Travel: 10%</p><p>Travel: 50%</p>",
    "<p>Travel: 10%. Travel: 50%.</p>",
  ]) assert.equal(posting.travelExpectation(html), null, html);
});

test("travel ignores illustrative and optional lists until a clear role section", () => {
  const list = "<ul><li>Willing to travel up to 20% of the time.</li></ul>";
  for (const intro of [
    "<p>Projects might involve the following, e.g.:</p>",
    "<p>Other skills that are nice to have:</p>",
    "<h3>Nice-to-haves</h3>",
    "<p>Optional qualifications</p>",
    "<p>Here is a sample week.</p>",
    "<p>Travel benefits</p>",
    "<p>Our benefits include</p>",
    "<h3>What we offer</h3>",
    "<h3>Sample week</h3><h4>Monday</h4>",
    "<h3>Example projects</h3><p>Key responsibilities</p>",
    "<h3>Example projects</h3><h4>Required qualifications</h4>",
    "<h3>Benefits</h3><h4>Travel</h4>",
  ]) {
    assert.equal(posting.travelExpectation(intro + list), null, intro);
    assert.equal(posting.travelExpectation(intro + list + "<h3>What You Bring</h3><li>Travel: 10%</li>"),
      "Travel: 10%", intro);
  }
});

test("a possible second limit after an ambiguous heading rules out quoting either one", () => {
  const role = "<h3>Requirements</h3><p>Travel: 10%</p>";
  for (const headings of [
    "<h3>Sample week</h3><h3>Monday</h3>",
    "<h4>Example projects</h4><h4>Customer visit</h4>",
    "<h3>Benefits</h3><h3>Getting around</h3>",
    "<h3>Benefits</h3><h3>Other details</h3>",
  ]) {
    const ambiguous = headings + "<li>Willing to travel up to 20% of the time.</li>";
    assert.equal(posting.travelExpectation(ambiguous), null, headings);
    assert.equal(posting.travelExpectation(role + ambiguous), null, headings);
    assert.equal(posting.travelExpectation(ambiguous + role), null, headings);
  }
  const arrangement = "<h3>Benefits</h3><p>Paid time off</p><h3>Work arrangement</h3><p>Travel: 50%</p>";
  assert.equal(posting.travelExpectation(arrangement), "Travel: 50%");
  assert.equal(posting.travelExpectation(role + arrangement), null);
  assert.equal(posting.travelExpectation(arrangement + role), null);
});

test("paragraph labels cannot hide a conflicting limit or promote a sample", () => {
  const role = "<h3>Requirements</h3><p>Travel: 20%</p>";
  for (const label of [
    "<h3>Preferred Qualifications</h3><p><strong>Required Qualifications</strong></p>",
    "<p>Preferred Qualifications</p><p>Required Qualifications:</p>",
    "<p>Optional skills</p><p><b>Requirements</b><br/></p>",
    "<p><b>Benefits</b></p><p><b>Work arrangement</b>:</p>",
    "<h3>Benefits</h3><p><strong>Travel requirements</strong></p>",
    "<h3>Benefits</h3><p><b>Logistics</b>:</p>",
    "<h3>Example projects</h3><p><strong>Key responsibilities</strong></p>",
  ]) {
    const other = label + "<p>Travel: 50%</p>";
    assert.equal(posting.travelExpectation(other), null, label);
    assert.equal(posting.travelExpectation(role + other), null, label);
    assert.equal(posting.travelExpectation(other + role), null, label);
    assert.equal(posting.travelExpectation(label + "<p>Experience with SQL.</p>" + role), "Travel: 20%", label);
  }
  for (const inline of [
    "<strong>Requirements:</strong><br/>Travel: 50%",
    "<strong>Travel requirements:</strong> up to 50%",
    "<b>Travel</b>: 50%",
    "Travel requirement: 50%",
  ]) {
    const mixed = "<h3>Benefits</h3><p>" + inline + "</p>";
    assert.equal(posting.travelExpectation(role + mixed), null, inline);
    assert.equal(posting.travelExpectation(mixed + role), null, inline);
  }
});

test("bold benefit bullets are not new role sections", () => {
  const role = "<h3>Qualifications</h3><p>Travel: 20%</p>";
  for (const bullet of [
    "<strong>Travel insurance</strong> is fully covered.",
    "<b>Travel insurance</b>",
    "<strong>Health and travel insurance</strong> for you and your family.",
    "<strong>100% coverage</strong> for travel insurance.",
    "<strong>Paid time off</strong> for all employees.</li><li>Travel insurance",
    "<strong>Paid time off</strong></li><li><strong>Travel insurance</strong> included.",
  ]) {
    const section = "<h3>Benefits</h3><ul><li>" + bullet + "</li></ul>";
    assert.equal(posting.travelExpectation(section), null, bullet);
    assert.equal(posting.travelExpectation(role + section), "Travel: 20%", bullet);
    assert.equal(posting.travelExpectation(section + role), "Travel: 20%", bullet);
  }
});

test("ordinary role prose and standalone preferences do not start excluded sections", () => {
  for (const prose of [
    "<p>We build tools for the insurance industry.</p>",
    "<p>Our main customers work in insurance.</p>",
    "<li>Work with insurance clients</li>",
    "<li>[Preferred] Experience with data tools (e.g. Spark)</li>",
    "<p>Tools you’ll use (e.g. Python):</p><ul><li>SQL</li></ul>",
    "<h3>Tools (e.g. Python)</h3><p>SQL</p>",
  ]) assert.equal(posting.travelExpectation("<h3>About the Role</h3>" + prose + "<li>Travel up to 50% is required.</li>"),
    "Travel up to 50% is required.", prose);
});

test("a second travel limit vetoes the quote even when it isn't phrased as a requirement", () => {
  const location = "<p><strong>Location: </strong>Singapore (Remote with up to 25% travel)</p>";
  const requirement = "<li>Willing to travel up to 20% of the time.</li>";
  assert.equal(posting.travelExpectation(location + requirement), null);
  assert.equal(posting.travelExpectation(requirement + location), null);
  assert.equal(posting.travelExpectation(requirement + "<p>Travel insurance is 100% covered.</p>"),
    "Willing to travel up to 20% of the time.");
  assert.equal(posting.travelExpectation("<h3>Benefits</h3><p>Travel: 100%</p><h3>Required qualifications</h3>" + requirement),
    "Willing to travel up to 20% of the time.");
  for (const mixed of [
    "Remote work is optional. Travel up to 25% is required.",
    "Travel: 25%. Remote work is preferred.",
    "We provide health insurance. Travel: 25%",
    "Travel insurance is covered; travel is required up to 25%.",
    "You must spend 25% of your time on the road with travel expenses covered.",
    "Travel expenses are covered, but 25% of your time on the road is required.",
    "Remote work is preferred, but travel is required up to 25%.",
  ]) {
    const paragraph = "<p>" + mixed + "</p>";
    assert.equal(posting.travelExpectation(paragraph + requirement), null, mixed);
    assert.equal(posting.travelExpectation(requirement + paragraph), null, mixed);
  }
});

test("remote options stay visible before the overflow disclosure in large groups", async () => {
  const siblings = ["Berlin", "Boston", "London", "Sydney"].map((location) => ({
    ...munich, location, id: `acme/${location}`,
  }));
  const route = loadPage(async () => ({ ...detail, siblings: [...siblings, india] }));
  const markup = renderToStaticMarkup(await route.page({ params }) as React.ReactNode);
  assert.match(markup, /Remote - India.*<details><summary>2 more<\/summary>.*Sydney<\/a><\/details>/);
});

test("previews and canonical URLs describe only the selected posting", async () => {
  const route = loadPage(async () => ({ ...detail, siblings: [india] }));
  const metadata = await route.metadata({ params }) as Metadata;
  const canonical = SITE_URL + "/jobs/acme/123";
  assert.equal(metadata.description, "Forward Deployed Engineer at Acme · Munich, Germany · Hybrid · €100K");
  assert.equal(metadata.alternates?.canonical, canonical);
  assert.equal(metadata.openGraph?.url, canonical);
  assert.equal(metadata.openGraph?.description, metadata.description);
  assert.equal(metadata.twitter?.description, metadata.description);
  assert.equal(posting.postingMetadata(india).description, "Forward Deployed Engineer at Acme · Remote - India · ₹5M");
});

test("JobPosting includes the visible description and escapes script terminators", () => {
  const title = "Engineer </script><script>test</script>";
  const value = posting.postingJsonLd({ ...munich, title }, detail.html)!;
  assert.ok(!value.includes("<"));
  const json = JSON.parse(value);
  assert.equal(json["@type"], "JobPosting");
  assert.equal(json.title, title);
  assert.equal(json.hiringOrganization.name, "Acme");
  assert.equal(json.datePosted, "2025-11-01T09:00:00.000Z");
  assert.equal(json.description, detail.html);
  assert.equal(json.jobLocation.address.addressLocality, "Munich");
  assert.equal(json.jobLocation.address.addressCountry, "Germany");
  assert.equal(json.jobLocationType, undefined);
});

test("a country abbreviation does not count as a second city", () => {
  for (const location of ["London, UK", "London, United Kingdom"]) {
    const job = { ...munich, location, places: ["London", "United Kingdom"] };
    const json = JSON.parse(posting.postingJsonLd(job, detail.html)!);
    assert.equal(json.jobLocation.address.addressCountry, "United Kingdom");
    assert.equal(json.jobLocation.address.addressLocality, "London");
  }
});

test("remote eligibility can use a country abbreviation in the description", () => {
  for (const [alias, country] of [["UK", "United Kingdom"], ["US", "United States"], ["USA", "United States"]]) {
    const job = { ...india, location: "Remote - " + alias, places: ["Remote", country] };
    const json = JSON.parse(posting.postingJsonLd(job, "Fully remote in the " + alias + ".")!);
    assert.equal(json.applicantLocationRequirements.name, country);
  }
});

test("a remote label does not establish nationwide eligibility", () => {
  assert.equal(posting.postingJsonLd(india, "<p>Expected to be based in Bengaluru.</p>"), null);
  assert.equal(posting.postingJsonLd(india, "<p>Fully remote in Canada.</p>"), null);
  const us = { ...india, location: "Remote - US", places: ["Remote", "United States"] };
  assert.equal(posting.postingJsonLd(us, "Fully remote in the US Pacific Northwest."), null);
  assert.equal(posting.postingJsonLd(us, "This role is not fully remote in the US."), null);
});

test("remote eligibility uses paragraph boundaries but ignores inline formatting", () => {
  const html = "<h3>Workplace</h3><p>Fully remote in <strong>India</strong>.</p>";
  assert.ok(posting.postingJsonLd(india, html));
  assert.ok(posting.postingJsonLd(india, html + "<p>Benefits include, but are not limited to, health insurance.</p>"));
  assert.ok(posting.postingJsonLd(india, html + "<p>Reimbursement is limited to one trip per year.</p>"));
  assert.equal(posting.postingJsonLd(india, "<p>Not <b>fully remote in India</b>.</p>"), null);
  for (const restricted of [
    "<h3>Fully remote in India</h3><p>Bengaluru applicants only.</p>",
    "<h3>Must live near Delhi</h3><p>Fully remote in India.</p>",
    "<p>Fully remote in India.</p><p>Hiring is limited to Bengaluru.</p>",
    "<p>Fully remote in India.</p><p>Applications are limited to Bengaluru residents.</p>",
    "<p>Fully remote in India. Limited to Bengaluru.</p>",
    "<h3>Fully remote in India</h3><p>You must be based in Bengaluru.</p>",
    "<p>Fully remote in India.</p><p>Candidates must live near <strong>Delhi</strong>.</p>",
    "<p>Applicants located in Mumbai only. Fully remote in India.</p>",
  ]) {
    assert.equal(posting.postingJsonLd(india, restricted), null);
  }
});

test("only the original publication date qualifies, not an update or republication", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [{
    id: 123, title: munich.title, absolute_url: munich.url, location: { name: munich.location },
    updated_at: munich.postedAt,
  }, {
    id: 124, title: munich.title, absolute_url: munich.url, location: { name: munich.location },
    first_published: munich.postedAt,
  }] }));
  const [job, original] = await fetchBoard({ name: "Acme", slug: "acme", ats: "greenhouse" });
  assert.equal(job.postedAt, munich.postedAt);
  assert.equal(posting.postingJsonLd(job, detail.html), null);
  assert.ok(posting.postingJsonLd(original, detail.html));
});

test("Ashby last-published dates remain visible but do not count as original dates", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [{
    id: "123", title: munich.title, jobUrl: munich.url, location: munich.location,
    publishedAt: munich.postedAt,
  }] }));
  const [job] = await fetchBoard({ name: "Acme", slug: "acme", ats: "ashby" });
  assert.equal(job.postedAt, munich.postedAt);
  assert.equal(posting.postingJsonLd(job, detail.html), null);
});

test("no JobPosting without a description, publication date, application or unambiguous location", () => {
  assert.equal(posting.postingJsonLd(munich, "<br>&nbsp;"), null);
  for (const patch of [
    { title: "" }, { company: "" }, { firstPublishedAt: undefined }, { firstPublishedAt: "invalid" },
    { url: "" }, { places: [] }, { ...india, location: "Remote", places: ["Remote"] },
    { ...india, location: "Remote - Mumbai", places: ["Mumbai", "India", "Remote"] },
    { ...india, workplace: "Hybrid" },
    { location: "Virginia", places: ["Virginia", "United States"] },
    { location: "San Francisco, New York, London", places: ["San Francisco", "United States"] },
  ]) {
    assert.equal(posting.postingJsonLd({ ...munich, ...patch }, detail.html), null);
  }
});
