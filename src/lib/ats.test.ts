import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeEntities, fetchBoard, isForwardDeployedEngineer, isInvestorBoard, parseBoardUrl, resolveApplyUrl, splitPlaces } from "./ats.ts";
import { filterRoles, groupRoles } from "./roles.ts";

test("keeps forward deployed engineering titles", () => {
  for (const t of [
    "Forward Deployed Engineer",
    "Senior FDSE",
    "Forward-Deployed Software Engineer - NYC",
    "Manager, Forward Deployed Engineering",
    "AI Engineer - FDE (Forward Deployed Engineer)",
    "Member of Technical Staff - Atlas FDE",
    "Forward Deployed Builder",
    "Forward Deployed Data Scientist",
    "Forward Deployed Research Scientist",
    "Forward Deployed Architect",
    "Forward Deployed Strategist",
    "Forward Deployed Software Engineer (Post-Sales)",
    "Forward—Deployed Software Engineer",
    "Forward\u00a0Deployed Software Engineer",
    "Forward&#x2011;Deployed Software Engineer",
    "Ｆｏｒｗａｒｄ Ｄｅｐｌｏｙｅｄ Ｓｏｆｔｗａｒｅ Ｅｎｇｉｎｅｅｒ",
  ]) assert.ok(isForwardDeployedEngineer(t), t);
});

test("keeps other names for the deployed engineer role", () => {
  for (const t of [
    "Deployed Engineer - Europe",
    "Partner Deployed Engineer - APAC",
    "Delta Engineer",
    "Forward Deployed AI Engineer",
    "Forward Deployed ML Engineer",
    "Forward Deployed Research Engineer",
    "AI Deployment Engineer",
    "AI Implementation Engineer",
    "AI Integration Engineer",
    "AI Field Engineer",
    "Customer AI Engineer",
    "Agent Deployment Engineer",
    "Applied Research Engineer, Customer Facing",
    "Deployment Strategist",
    "Deployed Architect, Professional Services",
    "Customer Deployment Engineer",
    "Deployment Success Engineer",
    "Agent Deployment Architect",
    "「デプロイメント・ストラテジスト（日本）」",
    "Founding Program Lead AI Deployment Strategist, South Korea",
  ]) assert.ok(isForwardDeployedEngineer(t), t);
});

test("drops non-engineering forward deployed titles", () => {
  for (const t of [
    "Applied AI Transformation Manager",
    "Applied Research Engineer",
    "Deployment Engineer",
    "Embedded AI Engineer – Android Automotive (On-Device Intelligence)",
    "Software Engineer, Backend",
    "Recruiter, Forward Deployed Engineering",
    "Account Executive",
    "Technical Program Manager, Forward Deployed Engineering",
    "Sr. Engagement Manager, FDE",
    "Sr. Delivery Partner Manager, FDE",
    "Forward Deployed Finance Engineer",
    "Forward Deployed Hardware Integration Engineer",
    "Hardware Engineer - Forward Deployed",
    "Electrical Engineer - Forward Deployed",
    "Mechanical Engineer - Forward Deployed",
    "Forward Deployed Build Engineer",
    "Chief of Staff, FDE",
    "Forward Deployed Engineer, Internal Tools",
    "Forward Deployed Engineering Recruiter",
    "Applied AI Engineering, Marketing",
    "AI Deployment Sales Engineer",
    "NotFDE Software Engineer",
  ]) assert.ok(!isForwardDeployedEngineer(t), t);
});

test("requires customer-delivery context for ambiguous AI aliases", () => {
  for (const title of ["Applied AI Engineer", "Applied AI Architect", "Applied AI Specialist", "Embedded AI Engineer"]) {
    assert.equal(isForwardDeployedEngineer(title), false, title);
    assert.equal(isForwardDeployedEngineer(title, "Build internal agent infrastructure with our product team."), false, title);
    assert.equal(isForwardDeployedEngineer(title, "You will work directly with customers to deploy production AI systems."), true, title);
    assert.equal(isForwardDeployedEngineer(title, "<h3>Responsibilities</h3>Build the core retrieval platform.<h3>Qualifications</h3>Experience working directly with customers and as a forward-deployed engineer."), false, title);
    assert.equal(isForwardDeployedEngineer(title, "You will be a pre-sales architect helping customers build AI prototypes."), false, title);
  }
  assert.equal(isForwardDeployedEngineer("Embedded AI Engineer – Android Automotive (On-Device Intelligence)", "Work directly with customers."), false);
});

test("retains customer and research-partner delivery responsibilities", () => {
  for (const description of [
    "<p>You'll advise and embed in partners' teams, building alongside their engineers.</p>",
    "<p>Work with labs to automate experiments end-to-end, from advising to writing production code.</p>",
    "<p>Work with research partners on molecular design, from advising to writing production code.</p>",
    "<p>Act as the technical point of contact for clients on their production AI systems.</p>",
    "<p>Act as the senior technical partner to client leadership on AI strategy.</p>",
    "Work directly with customers to gather requirements and improve their experience.",
  ]) assert.equal(isForwardDeployedEngineer("Applied AI Engineer", description), true, description);
});

test("deployment alone does not make applied research customer-facing", () => {
  for (const title of ["Applied Research Engineer, Deployment", "Applied Research Engineer, Model Deployment"]) {
    assert.equal(isForwardDeployedEngineer(title, "Deploy our internal research models."), false, title);
    assert.equal(isForwardDeployedEngineer(title, "As a Forward-Deployed Engineer, you own customer integrations."), true, title);
  }
  assert.equal(isForwardDeployedEngineer("Applied Research Engineer, Customer Deployments"), true);
});

test("keeps explicit current FDE evidence when the work improves customer experience", () => {
  for (const title of ["Applied AI Engineer", "Senior AI Engineer"]) {
    assert.equal(isForwardDeployedEngineer(title, "As a Forward-Deployed Engineer, you will improve the customer experience."), true, title);
    assert.equal(isForwardDeployedEngineer(title, "As a Forward-Deployed Engineer, you will improve customer experience with our product."), true, title);
  }
});

test("distinguishes current FDE role labels from prior FDE experience", () => {
  for (const title of ["Senior Platform Engineer", "Applied AI Engineer"]) {
    assert.equal(isForwardDeployedEngineer(title, "<p>Role:</p><p>Forward Deployed Engineering</p>"), true, title);
    assert.equal(isForwardDeployedEngineer(title, "<p><em>AI Engineering | Forward Deployed Engineering</em></p>"), true, title);
    assert.equal(isForwardDeployedEngineer(title, "About the role: Forward Deployed Engineering."), true, title);
    assert.equal(isForwardDeployedEngineer(title, "You will act as a Forward-Deployed Engineer, owning deployments."), true, title);
    assert.equal(isForwardDeployedEngineer(title, "As a Forward-Deployed Engineer, draw on your prior experience to own deployments."), true, title);
    assert.equal(isForwardDeployedEngineer(title, "<p>Build our internal platform.</p><p>We seek candidates with experience as a forward-deployed engineer.</p>"), false, title);
    assert.equal(isForwardDeployedEngineer(title, "In your previous role as a Forward-Deployed Engineer, you built integrations."), false, title);
    assert.equal(isForwardDeployedEngineer(title, "In your prior role as a Forward-Deployed Engineer, you built integrations."), false, title);
  }
});

test("ignores qualification-only customer experience under paragraph headings or plain paragraphs", () => {
  const role = "<p>Build our internal AI platform.</p>";
  for (const qualifications of [
    "<p>Qualifications</p><p>Experience working directly with customers.</p>",
    "<p>Experience working directly with customers.</p>",
    "<p>Experience\nworking directly with customers.</p>",
    "<p>We value prior experience\nas a forward-deployed engineer.</p>",
    "<p>We seek candidates with experience working directly with customers.</p>",
    "Requirements: Experience working directly with customers.",
    "<p>Requirements: Experience working directly with customers.</p>",
  ]) assert.equal(isForwardDeployedEngineer("Software Engineer, Applied AI", role + qualifications), false, qualifications);
});

test("only includes generic engineering titles when the current role is explicitly an FDE", () => {
  for (const title of ["Senior Professional Services Engineer", "Technical Deployment Lead", "Software Engineer, Applied AI", "Senior AI Engineer", "Senior Platform Engineer"]) {
    assert.equal(isForwardDeployedEngineer(title, "As a Forward-Deployed Engineer, you will ship customer integrations."), true, title);
    assert.equal(isForwardDeployedEngineer(title, "We value prior experience as a forward-deployed engineer. Build our internal platform."), false, title);
  }
  assert.equal(isForwardDeployedEngineer("Technical Deployment Lead", "As a Technical Deployment Lead on the Forward Deployed Engineering team, you own deployments."), true);
});

test("decodes ATS punctuation and numeric entities without failing on invalid code points", () => {
  assert.equal(decodeEntities("Forward&ndash;Deployed &#x65;ngineer &#8212; &#99999999;"), "Forward-Deployed engineer — &#99999999;");
});

test("classifies Lever and listed Ashby descriptions without extra requests", async (t) => {
  const title = "Applied AI Engineer";
  const description = "Work directly with customers to deploy production AI systems.";
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("api.lever.co")) return Response.json([
      { id: "external", text: title, hostedUrl: "https://example.com/external", description },
      { id: "internal", text: title, hostedUrl: "https://example.com/internal", description: "Build internal AI systems.", lists: [{ text: "Qualifications", content: "Experience working directly with customers." }] },
    ]);
    return Response.json({ jobs: [
      { id: "external", title, jobUrl: "https://example.com/external", descriptionHtml: description },
      { id: "internal", title, jobUrl: "https://example.com/internal", descriptionHtml: "Build internal AI systems." },
      { id: "hidden", title, jobUrl: "https://example.com/hidden", descriptionHtml: description, isListed: false },
    ] });
  });
  for (const ats of ["lever", "ashby"] as const) {
    const jobs = await fetchBoard({ ats, slug: "acme", name: "Acme" });
    assert.deepEqual(jobs.map((j) => j.id), ["acme/external"]);
    assert.equal(jobs[0].descriptionHtml, description);
  }
  assert.equal(calls.length, 2);
});

test("fetches only ambiguous Greenhouse descriptions with bounded concurrency", async (t) => {
  const company = { ats: "greenhouse", slug: "acme", name: "Acme" } as const;
  const jobs = [
    { id: 1, title: "Forward Deployed Engineer" },
    { id: 2, title: "Software Engineer" },
    ...Array.from({ length: 7 }, (_, i) => ({ id: i + 3, title: "Applied AI Engineer" })),
  ].map((j) => ({ ...j, absolute_url: `https://example.com/${j.id}` }));
  let active = 0;
  let maxActive = 0;
  const details: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith("/jobs?pay_transparency=true")) return Response.json({ jobs });
    const id = url.split("/").at(-1)!;
    details.push(id);
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise<void>((resolve) => setImmediate(resolve));
    active--;
    return Response.json({ content: Number(id) % 2 ? "Work directly with customers to deploy AI." : "Build internal AI tools." });
  });
  const result = await fetchBoard(company);
  assert.deepEqual(result.map((j) => j.id), ["acme/1", "acme/3", "acme/5", "acme/7", "acme/9"]);
  assert.equal(details.length, 7);
  assert.ok(!details.includes("1") && !details.includes("2"));
  assert.ok(maxActive > 1 && maxActive <= 4);
});

test("a failed Greenhouse detail request does not hide explicit FDE roles", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    if (String(input).endsWith("/jobs?pay_transparency=true")) return Response.json({ jobs: [
      { id: 1, title: "Forward Deployed Software Engineer", absolute_url: "https://example.com/1" },
      { id: 2, title: "Applied AI Engineer", absolute_url: "https://example.com/2" },
    ] });
    return new Response("Unavailable", { status: 503 });
  });
  const missing: string[] = [];
  const jobs = await fetchBoard({ ats: "greenhouse", slug: "acme", name: "Acme" }, (id) => missing.push(id));
  assert.deepEqual(missing, ["acme/2"]);
  assert.deepEqual(jobs.map((j) => j.id), ["acme/1"]);
  assert.equal(errors.mock.callCount(), 1);
});

test("normalizes places", () => {
  assert.deepEqual(splitPlaces(["Seatle, WA; Seattle"], false), ["Seattle", "United States"]);
  assert.deepEqual(splitPlaces(["Tbilisi, Georgia; Batumi, Georgia; GE-Kutaisi"], false),
    ["Tbilisi", "Georgia (country)", "Batumi", "Kutaisi"]);
  assert.deepEqual(splitPlaces(["Remote (Georgia - Tbilisi)"], true), ["Remote", "Georgia (country)"]);
  assert.deepEqual(splitPlaces(["Georgia (country), Europe"], false), ["Georgia (country)"]);
  assert.deepEqual(splitPlaces(["Remote - Canada and Georgia (country)"], true), ["Remote", "Canada", "Georgia (country)"]);
  assert.deepEqual(splitPlaces(["GE-Georgia-Remote"], true), ["Remote", "Georgia (country)"]);
  assert.deepEqual(splitPlaces(["San Francisco, CA; New York City, NY"], false), ["San Francisco", "United States", "New York"]);
  assert.deepEqual(splitPlaces(["Remote - US"], false), ["Remote", "United States"]);
  assert.deepEqual(splitPlaces(["London, United Kingdom"], true), ["London", "United Kingdom", "Remote"]);
  assert.deepEqual(splitPlaces(["Maryland; Virginia; Washington, D.C."], false), ["Maryland", "United States", "Virginia", "Washington, DC"]);
  assert.deepEqual(splitPlaces(["US-CA-Menlo Park"], false), ["San Francisco", "United States"]);
  assert.deepEqual(splitPlaces(["Austin"], false), ["Austin", "United States"]);
  assert.deepEqual(splitPlaces(["Munich, Bavaria, Germany"], false), ["Munich", "Germany"]);
  assert.deepEqual(splitPlaces(["Remote - India"], false), ["Remote", "India"]);
  assert.deepEqual(splitPlaces(["Singapore"], false), ["Singapore"]);
  assert.deepEqual(splitPlaces(["Hybrid"], false), []);
});

test("normalizes locations with hybrid and on-site qualifiers", () => {
  assert.deepEqual(splitPlaces(["Hybrid - New York, NY"], false), ["New York", "United States"]);
  assert.deepEqual(splitPlaces(["Hybrid: Arlington, VA"], false), ["Washington, DC", "United States"]);
  assert.deepEqual(splitPlaces(["Hybrid Austin"], false), ["Austin", "United States"]);
  assert.deepEqual(splitPlaces(["Colorado Springs - ONSITE"], false), ["Colorado Springs"]);
  assert.deepEqual(splitPlaces(["San Mateo On-site"], false), ["San Mateo"]);
  assert.deepEqual(splitPlaces(["On-site"], false), []);
});

test("uses geographic filter labels instead of employer and workplace labels", () => {
  assert.deepEqual(splitPlaces(["SF Office; NYC HQ; Boston Hub; Office - Bangalore"], false),
    ["San Francisco", "United States", "New York", "Boston", "Bengaluru", "India"]);
  assert.deepEqual(splitPlaces(["Sao Paulo; São Paulo Office; Avenida das Nações Unidas, 12901,11° andar São Paulo"], false),
    ["São Paulo", "Brazil"]);
  assert.deepEqual(splitPlaces(["Credal HQ (Brooklyn, NY)"], false), ["New York", "United States"]);
  assert.deepEqual(splitPlaces(["Acme Office (Seattle, WA)"], false), ["Seattle", "United States"]);
  assert.deepEqual(splitPlaces(["New York Office (Hybrid)"], false), ["New York", "United States"]);
  assert.deepEqual(splitPlaces(["Greater San Francisco Area"], false), ["San Francisco", "United States"]);
  assert.deepEqual(splitPlaces(["CANADA; Canada; MEXICO"], false), ["Canada", "Mexico"]);
  assert.deepEqual(splitPlaces(["Toronto - Remote"], true), ["Remote", "Toronto", "Canada"]);
  assert.deepEqual(splitPlaces(["Seattle – Remote"], true), ["Remote", "Seattle", "United States"]);
  assert.deepEqual(splitPlaces(["Virginia"], false), ["Virginia", "United States"]);
});

test("preserves an explicit Washington, DC location alongside statewide locations", () => {
  assert.deepEqual(splitPlaces(["Maryland; Remote - Washington D.C."], true), ["Maryland", "United States", "Remote", "Washington, DC"]);
  assert.deepEqual(splitPlaces(["Remote - Washington, D.C."], true), ["Remote", "Washington, DC", "United States"]);
  assert.deepEqual(splitPlaces(["Maryland; Virginia"], false), ["Maryland", "United States", "Virginia"]);
});

test("normalizes country-coded cities and remote regions", () => {
  assert.deepEqual(splitPlaces(["GB-London"], false), ["London", "United Kingdom"]);
  assert.deepEqual(splitPlaces(["JP-Tokyo"], false), ["Tokyo", "Japan"]);
  assert.deepEqual(splitPlaces(["AU-Melbourne; Sydney"], false), ["Melbourne", "Australia", "Sydney"]);
  assert.deepEqual(splitPlaces(["NZ-New Zealand-Remote"], false), ["Remote", "New Zealand"]);
  assert.deepEqual(splitPlaces(["NL-Netherlands-Remote; DE-Germany-Remote"], false), ["Remote", "Netherlands", "Germany"]);
  assert.deepEqual(splitPlaces(["XX-London"], false), ["XX-London"]);
});

test("indexes each explicitly named country for remote postings", () => {
  for (const location of ["United States & Canada", "US and Canada"]) {
    assert.deepEqual(splitPlaces([location], true), ["United States", "Canada", "Remote"], location);
  }
  for (const location of [
    "Remote in the US",
    "Remote in the USA",
    "Remote – USA",
    "United States -Remote",
    "Remote (USA - New York City, NY)",
    "Remote (USA - New York and Boston)",
  ]) {
    assert.deepEqual(splitPlaces([location], false), ["Remote", "United States"], location);
  }
  assert.deepEqual(splitPlaces(["Remote"], true), ["Remote"]);
  assert.deepEqual(splitPlaces(["Remote in the Americas"], true), ["Remote"]);
  assert.deepEqual(splitPlaces(["Remote in Canada - Waterloo"], true), ["Remote", "Canada"]);
  assert.deepEqual(splitPlaces(["Remote (Canada - Toronto and USA)"], true), ["Remote", "Canada", "United States"]);
  assert.deepEqual(splitPlaces(["Remote - Canada – Toronto & Waterloo and USA - New York and Boston"], true),
    ["Remote", "Canada", "United States"]);
  assert.deepEqual(splitPlaces(["Research and Development"], false), ["Research and Development"]);
});

test("uses the ATS workplace type separately from the location filters", async (t) => {
  const title = "Forward Deployed Engineer";
  const url = "https://example.com/job";
  const lever = { text: title, hostedUrl: url, categories: { location: "United States" } };
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.includes("lever.co")) return Response.json([
      { ...lever, id: "1", workplaceType: "remote" },
      { ...lever, id: "2", workplaceType: "unspecified" },
      { ...lever, id: "3", workplaceType: "hybrid", categories: { allLocations: ["Boston Hub", "Remote"] } },
    ]);
    if (url.includes("ashbyhq.com")) return Response.json({ jobs: [
      { id: "1", title, jobUrl: url, location: "New York", isRemote: true, workplaceType: "Hybrid" },
      { id: "2", title, jobUrl: url, location: "Remote - New York", isRemote: true, workplaceType: "OnSite" },
      { id: "3", title, jobUrl: url, location: "New York", isRemote: false, workplaceType: "Remote" },
      { id: "4", title, jobUrl: url, location: "New York", isRemote: true },
      { id: "5", title, jobUrl: url, location: "Remote - US", workplaceType: "Unspecified" },
    ] });
    return Response.json({ jobs: [
      { id: 1, title, absolute_url: url, metadata: [{ name: "Workplace", value: "On-site" }] },
      { id: 2, title, absolute_url: url, metadata: [{ name: "Location Type", value: null }, { name: "Work Type", value: "Remote" }] },
      { id: 3, title, absolute_url: url, metadata: [{ name: "Work Arrangement", value: "Hybrid" }] },
      { id: 4, title, absolute_url: url, metadata: [{ name: "Location Type", value: "Hybrid (Travel-Required)" }] },
    ] });
  });

  const [remote, unspecified, leverHybrid] = await fetchBoard({ ats: "lever", slug: "thinkahead", name: "AHEAD" });
  assert.deepEqual(remote.places, ["United States", "Remote"]);
  assert.equal(remote.workplace, "Remote");
  assert.equal(unspecified.workplace, undefined);
  assert.equal(leverHybrid.remote, false);
  assert.deepEqual(leverHybrid.places, ["Boston", "United States"]);

  const [hybrid, onSite, ashbyRemote, legacyRemote, locationRemote] = await fetchBoard({ ats: "ashby", slug: "example", name: "Example" });
  assert.equal(hybrid.workplace, "Hybrid");
  assert.deepEqual(hybrid.places, ["New York", "United States"]);
  assert.equal(onSite.workplace, "On-site");
  assert.deepEqual(onSite.places, ["United States"]);
  assert.deepEqual(ashbyRemote.places, ["New York", "United States", "Remote"]);
  assert.deepEqual(legacyRemote.places, ["New York", "United States", "Remote"]);
  assert.deepEqual(locationRemote.places, ["Remote", "United States"]);
  assert.deepEqual([hybrid, onSite, ashbyRemote, legacyRemote, locationRemote].map((j) => j.remote), [false, false, true, true, true]);
  const greenhouse = await fetchBoard({ ats: "greenhouse", slug: "example", name: "Example" });
  assert.deepEqual(greenhouse.map((j) => j.workplace), ["On-site", "Remote", "Hybrid", "Hybrid (Travel-Required)"]);
  assert.equal(greenhouse[1].remote, true);
});

test("recovers Greenhouse posting locations without overwriting real locations or workplace rules", async (t) => {
  const posting = (id: number, name: string, value: unknown) => ({
    id, title: "Senior Forward Deployed Engineer", absolute_url: "https://example.com",
    location: { name }, metadata: [{ name: "Job Posting Location", value }],
  });
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [
    posting(1, "Hybrid", ["Sydney, Australia", " Sweden ", null, ""]),
    posting(2, "Remote", "Austin, US"),
    posting(3, "London", ["New York"]),
    posting(4, "On-site", ["Remote", "SF Office"]),
    posting(5, "Hybrid", null),
  ] }));
  const jobs = await fetchBoard({ ats: "greenhouse", slug: "cloudflare", name: "Cloudflare" });
  assert.equal(jobs[0].location, "Sydney, Australia; Sweden");
  assert.equal(jobs[0].workplace, "Hybrid");
  assert.deepEqual(jobs[0].places, ["Sydney", "Australia", "Sweden"]);
  assert.equal(jobs[1].workplace, "Remote");
  assert.deepEqual(jobs[1].places, ["Austin", "United States", "Remote"]);
  assert.equal(jobs[2].location, "London");
  assert.deepEqual(jobs[3].places, ["San Francisco", "United States"]);
  assert.equal(jobs[3].remote, false);
  assert.equal(jobs[4].location, "Hybrid");
  assert.equal(filterRoles(groupRoles(jobs), { place: "Sweden" })[0]?.href, "/jobs/cloudflare/1");
});

test("uses an explicit on-site title location instead of a bare Greenhouse Remote location", async (t) => {
  const title = "Forward Deployed Engineer";
  const absolute_url = "https://example.com/job";
  const posting = { title, absolute_url, location: { name: "Remote" } };
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [
    { ...posting, id: 1, title: `${title} (Onsite - Lexington Park, MD)` },
    { ...posting, id: 2, title: `${title} - On-site – Boston, MA` },
    { ...posting, id: 3 },
    { ...posting, id: 4, title: `${title} (Onsite - Austin, TX)`, location: { name: "Remote - US" } },
    { ...posting, id: 5, title: `${title} - Remote or Onsite - Boston, MA` },
    { ...posting, id: 6, title: `${title} (Onsite - Boston, MA or Remote)` },
    { ...posting, id: 7, title: "Forward Deployed Remote Sensing Engineer (Onsite - Denver, CO)" },
    { ...posting, id: 8, title: `${title} (Onsite/Remote - Denver, CO)` },
  ] }));
  const jobs = await fetchBoard({ ats: "greenhouse", slug: "example", name: "Example" });
  assert.deepEqual(jobs.map(({ location, workplace, remote, places }) => ({ location, workplace, remote, places })), [
    { location: "Lexington Park, MD", workplace: "On-site", remote: false, places: ["Lexington Park", "United States"] },
    { location: "Boston, MA", workplace: "On-site", remote: false, places: ["Boston", "United States"] },
    { location: "Remote", workplace: undefined, remote: true, places: ["Remote"] },
    { location: "Remote - US", workplace: undefined, remote: true, places: ["Remote", "United States"] },
    { location: "Remote", workplace: undefined, remote: true, places: ["Remote"] },
    { location: "Remote", workplace: undefined, remote: true, places: ["Remote"] },
    { location: "Denver, CO", workplace: "On-site", remote: false, places: ["Denver", "United States"] },
    { location: "Remote", workplace: undefined, remote: true, places: ["Remote"] },
  ]);
  const roles = groupRoles(jobs);
  assert.deepEqual(filterRoles(roles, { place: "Lexington Park" }).map(({ href }) => href), ["/jobs/example/1"]);
  assert.deepEqual(filterRoles(roles, { place: "Remote" }).map(({ href }) => href).sort(), ["/jobs/example/3", "/jobs/example/4", "/jobs/example/5", "/jobs/example/6", "/jobs/example/8"]);
});

test("shows published Greenhouse pay ranges as compensation", async (t) => {
  const title = "Forward Deployed Engineer";
  const url = "https://example.com/job";
  const zone = (min: number, max: number) => ({ min_cents: min * 100, max_cents: max * 100, currency_type: "USD", title: "Zone Pay Range" });
  t.mock.method(globalThis, "fetch", async (input: string) => {
    assert.ok(input.includes("pay_transparency=true"));
    return Response.json({ jobs: [
      { id: 1, title, absolute_url: url, pay_input_ranges: [{ min_cents: 32000000, max_cents: 40500000, currency_type: "USD" }] },
      { id: 2, title, absolute_url: url, pay_input_ranges: [zone(182000, 250208), zone(163800, 225187)] },
      { id: 3, title, absolute_url: url, pay_input_ranges: [zone(150000, 200000), { min_cents: 9000000, max_cents: 12000000, currency_type: "GBP" }] },
      { id: 4, title, absolute_url: url, pay_input_ranges: [] },
      { id: 9, title, absolute_url: url, pay_input_ranges: [{ min_cents: 5000, max_cents: 5000, currency_type: "USD", title: "Hourly Rate:" }] },
      { id: 7, title, absolute_url: url, pay_input_ranges: [
        { min_cents: 14000000, max_cents: 18500000, currency_type: "USD", title: "On Target Earnings (OTE) based on level of experience" },
        { min_cents: 11200000, max_cents: 14800000, currency_type: "USD", title: "Base Salary based on level of experience" },
      ] },
      { id: 8, title, absolute_url: url, pay_input_ranges: [{ min_cents: 13716000, max_cents: 22848000, currency_type: "USD", title: "Compensation Range (TTC / OTE)" }] },
      { id: 6, title, absolute_url: url, pay_input_ranges: [{ min_cents: 15150000, max_cents: 16150000, currency_type: "JPY" }] },
      { id: 5, title, absolute_url: url },
    ] });
  });
  const jobs = await fetchBoard({ ats: "greenhouse", slug: "example", name: "Example" });
  assert.deepEqual(jobs.map((j) => j.compensation), ["$320K – $405K", "$164K – $250K", "$150K – $200K / £90K – £120K", null, "$50/hr", "$112K – $148K", "$137K – $228K", "¥15M – ¥16M", null]);
});

test("parses board urls", () => {
  assert.deepEqual(parseBoardUrl("https://jobs.ashbyhq.com/openai/abc"), { ats: "ashby", slug: "openai" });
  assert.deepEqual(parseBoardUrl("https://job-boards.greenhouse.io/Anthropic/jobs/1"), { ats: "greenhouse", slug: "anthropic" });
  assert.deepEqual(parseBoardUrl("https://boards.greenhouse.io/embed/job_app?for=vercel&token=1"), { ats: "greenhouse", slug: "vercel" });
  assert.deepEqual(parseBoardUrl("https://jobs.lever.co/palantir/xyz/apply"), { ats: "lever", slug: "palantir" });
  assert.deepEqual(parseBoardUrl("https://jobs.eu.lever.co/Example/xyz/apply"), { ats: "lever", slug: "example", leverRegion: "eu" });
  assert.equal(parseBoardUrl("https://example.com/jobs"), null);
});

test("uses the regional Lever API without changing the posting or its hosted URL", async (t) => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(url);
    const host = new URL(url).hostname === "api.eu.lever.co" ? "jobs.eu.lever.co" : "jobs.lever.co";
    return Response.json([{ id: "123", text: "Forward Deployed Engineer", hostedUrl: `https://${host}/example/123` }]);
  });
  const company = { ats: "lever", slug: "example", name: "Example" } as const;
  const [global] = await fetchBoard(company);
  const [eu] = await fetchBoard({ ...company, leverRegion: "eu" });
  assert.deepEqual(requests, [
    "https://api.lever.co/v0/postings/example?mode=json",
    "https://api.eu.lever.co/v0/postings/example?mode=json",
  ]);
  assert.equal(eu.id, "example/123");
  assert.equal(global.url, "https://jobs.lever.co/example/123");
  assert.equal(eu.url, "https://jobs.eu.lever.co/example/123");
});

test("flags venture capital portfolio boards", () => {
  for (const s of ["pear-vc", "Pear VC", "a16z", "accel", "sequoia-capital", "greylock-portfolio", "general-catalyst"]) {
    assert.equal(isInvestorBoard(s), true, s);
  }
  for (const s of ["fundamental", "vercel", "capitalone", "anthropic", "advanced", "indexify"]) {
    assert.equal(isInvestorBoard(s), false, s);
  }
});

test("prefers posting-specific Apply links, then company overrides, then the ATS link", () => {
  const company = { ats: "ashby", slug: "acme", name: "Acme" } as const;
  const job = { id: "acme/123+abc", url: "https://jobs.ashbyhq.com/acme/123+abc" };
  const careers = "https://example.com/careers";
  assert.equal(resolveApplyUrl(company, job), job.url);
  assert.equal(resolveApplyUrl({ ...company, applyUrl: careers }, job), careers);
  assert.equal(resolveApplyUrl({ ...company, applyUrl: `${careers}?job={id}` }, job), `${careers}?job=123%2Babc`);
  assert.equal(resolveApplyUrl({ ...company, applyUrl: careers, applyUrls: { "123+abc": `${careers}/engineering#apply` } }, job), `${careers}/engineering#apply`);
});
