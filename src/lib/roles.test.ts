import { test } from "node:test";
import assert from "node:assert/strict";
import companies from "../../data/companies.json" with { type: "json" };
import { placesForPosting, type Job } from "./ats.ts";
import {
  chunk,
  companyAliases,
  countBy,
  countPlaces,
  filterRoles,
  filtersFromSearch,
  filtersHref,
  formatDate,
  groupByCompany,
  groupRoles,
  localPlaces,
  pageFromPath,
  pageHref,
  paginate,
  roleListKey,
  rolePlaces,
  sortByPosted,
  summarizePlaces,
  type CompanyGroup,
} from "./roles.ts";

const job = (o: Partial<Job>): Job => ({
  id: "a/1",
  title: "Forward Deployed Engineer",
  company: "Acme",
  companySlug: "acme",
  location: "London",
  places: ["London"],
  remote: false,
  team: null,
  compensation: null,
  url: "https://example.com",
  postedAt: "2026-10-01T00:00:00Z",
  ...o,
});

test("groups per-city postings into one role", () => {
  const roles = groupRoles([
    job({ id: "acme/1" }),
    job({ id: "acme/2", title: "Forward  Deployed Engineer ", places: ["Paris"], postedAt: "2026-10-05T00:00:00Z" }),
    job({ id: "b/1", companySlug: "beta", company: "Beta" }),
  ]);
  assert.equal(roles.length, 2);
  const acme = roles.find((r) => r.companySlug === "acme")!;
  assert.deepEqual(acme.places, ["London", "Paris"]);
  assert.equal(acme.href, "/jobs/acme/2");
  assert.ok(!("search" in acme));
  assert.equal(filterRoles(roles, { q: "paris" })[0].href, "/jobs/acme/2");
  assert.equal(acme.postedAt, "2026-10-05T00:00:00Z");
});

test("lists and counts all boards for a company under one filter slug", () => {
  const aliases = companyAliases(companies);
  const roles = groupRoles([
    job({ id: "spacexglobal/1", companySlug: "spacexglobal", company: "SpaceX", places: ["Paris"] }),
    job({ id: "spacex/1", companySlug: "spacex", company: "SpaceX" }),
    job({ id: "acme/1", title: "A different role" }),
  ], aliases);
  assert.deepEqual(countBy(roles, (r) => [r.companySlug]), [["spacex", 2], ["acme", 1]]);
  const spaceX = groupByCompany(roles).find(({ slug }) => slug === "spacex")!;
  assert.equal(spaceX.name, "SpaceX");
  assert.deepEqual(spaceX.roles.map(({ href }) => href), ["/jobs/spacexglobal/1", "/jobs/spacex/1"]);
  assert.equal(spaceX.roles[0].key, "spacexglobal:forward deployed engineer");

  for (const slug of ["spacexglobal", "spacex"]) {
    const filters = filtersFromSearch(`?company=${slug}`, roles, aliases);
    assert.equal(filtersHref(filters), "/?company=spacex");
    assert.deepEqual(filterRoles(roles, filters), spaceX.roles);
  }
});

test("resolves a board slug even when its board supplies no roles", () => {
  const aliases = companyAliases(companies);
  const roles = groupRoles([job({ id: "spacex/1", companySlug: "spacex", company: "SpaceX" })], aliases);
  assert.deepEqual(filterRoles(roles, filtersFromSearch("?company=spacexglobal", roles, aliases)), roles);
});

test("folds titles that differ only in punctuation into one role", () => {
  const roles = groupRoles([
    job({ id: "acme/1", title: "Applied AI Engineer, Startups", location: "San Francisco", places: ["San Francisco"] }),
    job({ id: "acme/2", title: "Applied AI Engineer - Startups", places: ["London"] }),
    job({ id: "acme/3", title: "Lead Forward Deployed Engineer \u2013 Migration (Full-stack)", places: ["Sydney"] }),
    job({ id: "acme/4", title: "Lead Forward-Deployed Engineer - Migration | Full Stack", places: ["Berlin"] }),
  ]);
  assert.equal(roles.length, 2);
  assert.deepEqual(roles.find((r) => r.title.startsWith("Lead"))!.places, ["Sydney", "Berlin"]);
  const startups = roles.find((r) => r.title.startsWith("Applied"))!;
  assert.deepEqual(startups.places, ["San Francisco", "London"]);
  assert.equal(startups.key, "acme:applied ai engineer, startups");
  assert.equal(groupRoles([job({ title: "FDE II" }), job({ id: "a/2", title: "FDE I" })]).length, 2);
  assert.deepEqual(filterRoles(roles, { q: "applied ai engineer, startups london" })[0]?.places, ["London"]);
});

test("filters by place, company and words", () => {
  const roles = groupRoles([
    job({ id: "a/1", title: "Staff Forward Deployed Engineer" }),
    job({ id: "b/1", companySlug: "beta", company: "Beta", places: ["Remote"], remote: true }),
  ]);
  assert.equal(filterRoles(roles, { place: "Remote" }).length, 1);
  assert.equal(filterRoles(roles, { company: "acme" }).length, 1);
  assert.equal(filterRoles(roles, { q: "staff london" }).length, 1);
  assert.equal(filterRoles(roles, { q: "beta" })[0].company, "Beta");
});

test("keeps shared location filters working when labels change case", () => {
  const roles = groupRoles([
    job({ id: "acme/1", location: "Canada", places: ["Canada"] }),
    job({ id: "acme/2", location: "London", places: ["London"] }),
  ]);
  for (const search of ["?place=CANADA", "?location=CANADA"]) {
    const filters = filtersFromSearch(search, roles);
    assert.equal(filters.place, "Canada");
    assert.equal(filterRoles(roles, filters)[0]?.href, "/jobs/acme/1");
    assert.deepEqual(filterRoles(roles, filtersFromSearch(search)), filterRoles(roles, filters));
  }
  assert.equal(filtersFromSearch("?place=London&location=CANADA", roles).place, "London");
});

test("both city spellings and old links select the same postings, not nearby labels", () => {
  const roles = groupRoles([
    job({ id: "acme/1", location: "Montreal", places: ["Montreal"] }),
    job({ id: "acme/2", location: "Montréal", places: ["Montréal"], postedAt: "2026-10-02" }),
    job({ id: "acme/3", location: "Montreal West", places: ["Montreal West"], remote: true, postedAt: "2026-10-03" }),
    job({ id: "beta/1", companySlug: "beta", company: "Beta", location: "Montreal", places: ["Montreal"] }),
  ]);
  for (const place of ["Montreal", "Montréal", "MONTRE\u0301AL"]) {
    const matches = filterRoles(roles, { place });
    assert.deepEqual(matches.map((r) => r.href), ["/jobs/acme/2", "/jobs/beta/1"]);
    assert.deepEqual(matches[0].postings.map((p) => p.displayPlaces), [["Montreal"], ["Montréal"]]);
    assert.deepEqual(rolePlaces(matches[1]), ["Montreal"]);
    assert.deepEqual(filterRoles(roles, { place, remote: true }), []);
    for (const param of ["place", "location"]) {
      const filters = filtersFromSearch(`?${param}=${encodeURIComponent(place)}&company=beta`, roles);
      assert.equal(filters.place, "Montréal");
      assert.deepEqual(filterRoles(roles, filters), [matches[1]]);
    }
  }
});

test("counts a city once per role and keeps its picker label when other filters narrow the list", () => {
  const roles = groupRoles([
    job({ id: "acme/1", location: "Zurich; Zürich", places: ["Zurich", "Zürich"] }),
    job({ id: "acme/2", location: "Zürich", places: ["Zürich"] }),
    job({ id: "acme/3", location: "Switzerland - Zurich", places: ["Switzerland - Zurich"] }),
    job({ id: "beta/1", companySlug: "beta", company: "Beta", location: "Zurich", places: ["Zurich"], remote: true }),
  ]);
  assert.deepEqual(countPlaces(roles), [["Zürich", 2], ["Switzerland - Zurich", 1]]);
  const remote = filterRoles(roles, { remote: true });
  assert.deepEqual(countPlaces(roles, remote), [["Zürich", 1]]);
  assert.deepEqual(filterRoles(roles, { place: "Zürich", remote: true }), remote);
});

test("a saved city link survives a refresh with only the other spelling", () => {
  for (const [old, current] of [["Bogota", "Bogotá"], ["Bogotá", "Bogota"]]) {
    const roles = groupRoles([job({ location: current, places: [current] })]);
    const search = filtersHref({ place: old, q: "FDE", sort: "newest" }).slice(1);
    assert.deepEqual(filterRoles(roles, filtersFromSearch(search)), roles);
    assert.equal(filtersHref(filtersFromSearch(search, roles)), filtersHref({ place: current, q: "FDE", sort: "newest" }));
  }
});

test("keeps names in different countries, country filters and non-Latin letters distinct", () => {
  const roles = groupRoles(["US-CA-San Jose", "CR-San José", "MX-México", "Mexico", "さか", "さが"].map((location, i) =>
    job({ id: `acme/${i}`, location, places: placesForPosting(location, false) }),
  ));
  const counts = new Map(countPlaces(roles));
  for (const [place, i] of [["San Jose", 0], ["San José", 1], ["México", 2], ["さか", 4], ["さが", 5]] as const) {
    const filters = filtersFromSearch(`?place=${place}`, roles);
    assert.equal(counts.get(place), 1);
    assert.deepEqual(filterRoles(roles, filters)[0].postings.map((p) => p.href), [`/jobs/acme/${i}`]);
  }
  assert.equal(filterRoles(roles, { place: "Mexico" })[0].postings.length, 2);
});

test("multi-location postings only supply country evidence for the corresponding city", () => {
  const locations = ["Montréal; New York", "Montreal, Canada", "US-CA-San Jose; London", "CR-Heredia; CR-San José; New York"];
  const roles = groupRoles(locations.map((location, i) =>
    job({ id: `acme/${i}`, title: `FDE ${i}`, location, places: placesForPosting(location, false) }),
  ));
  const counts = new Map(countPlaces(roles));
  assert.equal(counts.get("Montréal"), 2);
  assert.ok(!counts.has("Montreal"));
  assert.deepEqual(filterRoles(roles, { place: "San Jose" }).map((r) => r.href), ["/jobs/acme/2"]);
  assert.deepEqual(filterRoles(roles, { place: "San José" }).map((r) => r.href), ["/jobs/acme/3"]);
});

test("an explicit country outweighs a guess based on the city name", () => {
  for (const [first, second, expected] of [
    ["San Jose, CA", "San José, Costa Rica", 1],
    ["San Jose, Costa Rica", "San José, Costa Rica", 2],
    ["San Jose, Mexico", "San José, Mexico", 2],
    ["Montreal, Canada", "Montréal, Québec", 2],
  ] as const) {
    const roles = groupRoles([first, second].map((location, i) =>
      job({ id: `acme/${i}`, location, places: placesForPosting(location, false) }),
    ));
    assert.equal(filterRoles(roles, { place: roles[0].places[0] })[0].postings.length, expected, first);
  }
});

test("hyphenated and spaced terms match the same roles", () => {
  const roles = groupRoles([
    job({ id: "acme/1" }),
    job({ id: "acme/2", title: "Staff Forward-Deployed Engineer" }),
    job({ id: "acme/3", title: "Staff Forward Engineer" }),
  ]);
  const spaced = filterRoles(roles, { q: "forward deployed engineer" });
  assert.equal(spaced.length, 2);
  assert.deepEqual(filterRoles(roles, { q: "forward-deployed engineer" }), spaced);
  assert.deepEqual(filterRoles(roles, { q: "forward‑deployed engineer" }), spaced);
});

test("expands whole FDE and FDSE tokens and keeps literal hits", () => {
  const roles = groupRoles([
    job({ title: "Forward-Deployed Engineer" }),
    job({ title: "Forward‑Deployed Software Engineer" }),
    job({ title: "Staff FDE" }),
    job({ title: "Senior FDSE" }),
    job({ title: "Applied AI Engineer", company: "Ofdesign" }),
  ]);
  assert.equal(filterRoles(roles, { q: "FdE London" }).length, 4);
  assert.equal(filterRoles(roles, { q: "FDSE-London" }).length, 2);
  assert.equal(filterRoles(roles, { q: "(FDE) staff" })[0]?.title, "Staff FDE");
  assert.equal(filterRoles(roles, { q: "AI" }).length, 1);
  assert.deepEqual(filterRoles(roles, { q: "fdeveloper" }), []);
});

test("uses the ATS title normalization for acronym searches", () => {
  const roles = groupRoles([
    job({ title: "Ｆｏｒｗａｒｄ Ｄｅｐｌｏｙｅｄ Ｅｎｇｉｎｅｅｒ" }),
    job({ title: "Forward&#x2011;Deployed Software Engineer" }),
  ]);
  assert.deepEqual(filterRoles(roles, { q: "FDE" }), roles);
  assert.equal(filterRoles(roles, { q: "FDSE" }).length, 1);
});

test("resolves short codes against geography, never title, team, company or state substrings", () => {
  const roles = groupRoles([
    job({ id: "acme/1", location: "San Francisco, CA", places: ["San Francisco", "United States"] }),
    job({ id: "acme/2", location: "New York", places: ["New York", "United States"] }),
    job({ id: "acme/3", location: "Toronto", places: ["Toronto", "Canada"] }),
    job({ id: "acme/4", company: "Dust", title: "Customer AI Engineer", team: "SF", location: "Paris", places: ["Paris", "France"] }),
    job({ id: "acme/5", location: "São Paulo", places: ["São Paulo", "Brazil"] }),
  ]);
  assert.equal(filtersFromSearch("?place=Sao+Paulo", roles).place, "São Paulo");
  for (const [q, id] of [["SF", 1], ["NYC US", 2], ["CA", 3], ["FR", 4], ["sao paulo BR", 5]] as const) {
    const matches = filterRoles(roles, { q });
    assert.deepEqual(matches.flatMap((r) => r.postings.map((p) => p.href)), [`/jobs/acme/${id}`]);
  }
  for (const q of ["US", "usa", "U.S."]) {
    assert.deepEqual(filterRoles(roles, { q }).map((r) => r.postings.length), [2]);
  }
  assert.deepEqual(filterRoles(roles, { q: "SF NYC" }), []);
  assert.deepEqual(filterRoles(roles, { q: "FDE SF", place: "Canada" }), []);
});

test("city aliases find cities in qualified remote locations", () => {
  const roles = groupRoles([job({
    location: "Remote (USA - New York City, NY)", places: ["Remote", "United States"], remote: true,
  })]);
  assert.deepEqual(filterRoles(roles, { q: "NYC" }), roles);
  assert.deepEqual(filterRoles(roles, { q: "SF" }), []);
});

test("country aliases also find explicit countries outside the derived place list", () => {
  const roles = groupRoles([job({ location: "Dubai, United Arab Emirates", places: ["Dubai"] })]);
  for (const q of ["AE", "UAE"]) assert.deepEqual(filterRoles(roles, { q }), roles);
  assert.deepEqual(filterRoles(roles, { q: "US" }), []);
});

test("country codes don't match overlapping US state names", () => {
  const roles = groupRoles([
    job({ id: "acme/1", location: "New Mexico", places: ["New Mexico", "United States"] }),
    job({ id: "acme/2", location: "Georgia", places: ["Georgia", "United States"] }),
    job({ id: "acme/3", location: "Mexico City", places: ["Mexico City", "Mexico"] }),
    job({ id: "acme/4", location: "Tbilisi, Georgia; Boston", places: ["Tbilisi", "Georgia (country)", "Boston", "United States"] }),
  ]);
  assert.deepEqual(filterRoles(roles, { q: "MX" })[0].places, ["Mexico City", "Mexico"]);
  assert.equal(filterRoles(roles, { place: "Georgia" })[0].href, "/jobs/acme/2");
  assert.equal(filterRoles(roles, { place: "Georgia (country)" })[0].href, "/jobs/acme/4");
  assert.deepEqual(filterRoles(roles, { q: "GE" })[0].postings.map((p) => p.href), ["/jobs/acme/4"]);
});

test("distinguishes country codes from company suffixes and prepositions", () => {
  const roles = groupRoles([job({ company: "Agile Robots SE" })]);
  assert.deepEqual(filterRoles(roles, { q: "Agile Robots SE" }), roles);
  assert.deepEqual(filterRoles(roles, { q: "engineer in London" }), roles);
  assert.deepEqual(filterRoles(roles, { q: "SE" }), []);
  assert.deepEqual(filterRoles(roles, { q: "IN engineer" }), []);
});

test("remote search, legacy links and the workplace filter select the same postings", () => {
  const roles = groupRoles([
    job({ id: "acme/1", location: "Boston Hub; Remote", places: ["Boston", "United States"], workplace: "Hybrid", team: "Remote" }),
    job({ id: "acme/2", location: "London", places: ["London", "United Kingdom", "Remote"], remote: true }),
    job({ id: "acme/3", title: "Remote Sensing FDE", location: "Sydney", places: ["Sydney", "Australia"] }),
  ]);
  const matches = filterRoles(roles, { remote: true });
  assert.deepEqual(matches.map((r) => r.href), ["/jobs/acme/2"]);
  for (const filters of [
    { q: "remote" }, { q: "Remote FDE UK" }, { q: "remote-GB" }, { place: "Remote" },
    filtersFromSearch("?location=REMOTE"), filtersFromSearch("?place=Remote"),
    { place: "United Kingdom", remote: true },
  ]) assert.deepEqual(filterRoles(roles, filters), matches);
  assert.deepEqual(filterRoles(roles, { q: "remote US" }), []);
  assert.deepEqual(filterRoles(roles, { remote: true, place: "United States" }), []);
  assert.deepEqual(filtersFromSearch("?place=Remote"), { place: undefined, remote: true, company: undefined, q: undefined });
  const filters = { place: "United States", remote: true, q: "FDE", company: "acme" };
  assert.deepEqual(filtersFromSearch(filtersHref(filters).slice(1)), filters);
  assert.equal(roleListKey({ remote: true }, 3), "/?remote=1@1");
});

test("formats dates like the archive list", () => {
  assert.equal(formatDate("2026-10-05T12:00:00Z"), "Oct 5 2026");
  assert.equal(formatDate(null), "");
});

test("narrows grouped locations and links to the newest matching posting", () => {
  const roles = groupRoles([
    job({ id: "acme/8899736002", location: "Munich, Germany", places: ["Munich", "Germany"], postedAt: "2026-10-15T00:00:00Z" }),
    job({ id: "acme/8503068002", location: "Remote - India", places: ["Remote", "India"], remote: true }),
    job({ id: "acme/3", location: "Bangalore, India", places: ["Bengaluru", "India"], postedAt: "2026-10-07T00:00:00Z" }),
  ]);
  for (const filters of [{ place: "India" }, { q: "India" }, { q: "engineer INDIA", place: "India" }]) {
    const [role] = filterRoles(roles, filters);
    assert.deepEqual(role.places, ["Remote", "India", "Bengaluru"]);
    assert.equal(role.href, "/jobs/acme/3");
    assert.equal(role.postedAt, "2026-10-07T00:00:00Z");
    assert.equal(role.remote, true);
    assert.equal(role.postings.length, 2);
  }
  for (const filters of [{}, { q: "deploy" }, { q: "acm" }, { q: "   " }]) {
    assert.deepEqual(filterRoles(roles, filters), roles);
  }
  assert.deepEqual(filterRoles(roles, { place: "Germany", q: "India" }), []);
  assert.deepEqual(filterRoles(roles, { q: "Munich Bangalore" }), []);
  assert.deepEqual(filterRoles(roles, { q: "unknown" }), []);
  assert.deepEqual(filterRoles([], { q: "India" }), []);
  assert.deepEqual(roles[0].places, ["Munich", "Germany", "Remote", "India", "Bengaluru"]);
});

test("matches whole location words and normalized places, but title and company substrings", () => {
  const roles = groupRoles([
    job({ id: "acme/1", location: "Indiana", places: ["Indiana", "United States"] }),
    job({ id: "acme/2", location: "Bangalore, India", places: ["Bengaluru", "India"] }),
  ]);
  assert.equal(filterRoles(roles, { q: "india" })[0].href, "/jobs/acme/2");
  assert.equal(filterRoles(roles, { q: "Bengaluru" })[0].href, "/jobs/acme/2");
  assert.equal(filterRoles(roles, { q: "Indiana" })[0].href, "/jobs/acme/1");
  assert.deepEqual(filterRoles(roles, { q: "Bangal" }), []);
  assert.deepEqual(filterRoles(groupRoles([job({ location: "Indiana", places: ["Indiana"] })]), { q: "India" }), []);
  const titleMatch = groupRoles([job({ title: "Indiana Engineer" })]);
  assert.deepEqual(filterRoles(titleMatch, { q: "India" }), titleMatch);
  const companyMatch = groupRoles([job({ company: "Indiana AI" })]);
  assert.deepEqual(filterRoles(companyMatch, { q: "India" }), companyMatch);
});

test("groups roles by company, companies A-Z", () => {
  const role = (companySlug: string, title: string) => ({
    key: `${companySlug}:${title}`,
    title,
    company: companySlug.toUpperCase(),
    companySlug,
    places: [],
    remote: false,
    postedAt: null,
    href: "",
    postings: [],
  });
  const groups = groupByCompany([role("b", "FDE"), role("a", "FDE"), role("b", "Senior FDE")]);
  assert.deepEqual(
    groups.map((g) => [g.name, g.roles.map((r) => r.title)]),
    [
      ["A", ["FDE"]],
      ["B", ["FDE", "Senior FDE"]],
    ],
  );
});

test("round-trips filters through the URL", () => {
  const f = { place: "New York", company: "acme", q: "staff" };
  assert.deepEqual(filtersFromSearch(filtersHref(f).slice(1)), f);
  assert.equal(filtersHref({}), "/");
  assert.deepEqual(filtersFromSearch("?q=%20"), { place: undefined, company: undefined, q: undefined });
});

test("localPlaces shows cities ahead of their countries", () => {
  assert.deepEqual(localPlaces(["United States", "New York", "San Francisco", "Remote"]), ["New York", "San Francisco", "Remote"]);
  assert.deepEqual(localPlaces(["Canada", "CANADA", "Mexico"]), ["Canada", "Mexico"]);
  assert.deepEqual(localPlaces(["United States", "Remote"]), ["United States", "Remote"]);
});

test("rolePlaces omits derived countries while keeping standalone country postings", () => {
  const [threeCities] = groupRoles([
    job({ id: "acme/1", location: "Munich, Germany", places: ["Munich", "Germany"] }),
    job({ id: "acme/2", location: "London, UK", places: ["London", "United Kingdom"] }),
    job({ id: "acme/3", location: "Paris, France", places: ["Paris", "France"] }),
  ]);
  assert.deepEqual(rolePlaces(threeCities), ["Munich", "London", "Paris"]);
  assert.equal(summarizePlaces(rolePlaces(threeCities)), "Munich, London, Paris");

  const [mixed] = groupRoles([
    job({ id: "acme/1", location: "Cambridge, MA", places: ["Cambridge", "United States"] }),
    job({ id: "acme/2", location: "India", places: ["India"] }),
    job({ id: "acme/3", location: "London, UK", places: ["London", "United Kingdom"] }),
    job({ id: "acme/4", location: "Remote", places: ["Remote"], remote: true }),
  ]);
  assert.deepEqual(rolePlaces(mixed), ["Cambridge", "India", "London", "Remote"]);
  assert.equal(summarizePlaces(rolePlaces(mixed)), "Cambridge, India, London +1");

  const [countryRemote] = groupRoles([
    job({ id: "acme/1", location: "Remote - United States", places: ["Remote", "United States"], remote: true }),
  ]);
  assert.deepEqual(rolePlaces(countryRemote), ["Remote", "United States"]);

  const [commaRemote] = groupRoles([
    job({ id: "acme/1", location: "Remote, United States", places: ["Remote", "United States"], remote: true }),
  ]);
  assert.deepEqual(rolePlaces(commaRemote), ["Remote", "United States"]);

  const [codedRemote] = groupRoles([
    job({ id: "acme/1", location: "US-Remote", places: ["Remote", "United States"], remote: true }),
  ]);
  assert.deepEqual(rolePlaces(codedRemote), ["Remote", "United States"]);

  const [mixedSinglePosting] = groupRoles([
    job({
      id: "acme/1",
      location: "London, UK; Remote - India",
      places: ["London", "United Kingdom", "Remote", "India"],
      remote: true,
    }),
  ]);
  assert.deepEqual(rolePlaces(mixedSinglePosting), ["London", "Remote", "India"]);

  const [europeCountries] = groupRoles([
    job({
      id: "acme/1",
      location: "Belgium; Germany; Netherlands; United Kingdom",
      places: ["Belgium", "Germany", "Netherlands", "Remote", "United Kingdom"],
      remote: true,
    }),
  ]);
  assert.deepEqual(rolePlaces(europeCountries), ["Belgium", "Germany", "Netherlands", "Remote", "United Kingdom"]);
});

test("pages break between companies once a page is full", () => {
  const group = (slug: string, n: number): CompanyGroup => ({
    slug,
    name: slug,
    roles: groupRoles(Array.from({ length: n }, (_, i) => job({ id: `${slug}/${i}`, title: `FDE ${i}`, companySlug: slug, company: slug }))),
  });
  const pages = paginate([group("a", 3), group("b", 2), group("c", 4), group("d", 1)], 5);
  assert.deepEqual(
    pages.map((p) => p.map((g) => g.slug)),
    [["a", "b"], ["c", "d"]],
  );
  assert.deepEqual(paginate([], 5), []);
  assert.equal(pages.flat().reduce((n, g) => n + g.roles.length, 0), 10);
});

test("page URLs round-trip", () => {
  assert.equal(pageHref(1), "/");
  assert.equal(pageHref(3), "/page/3");
  assert.equal(pageFromPath("/page/3"), 3);
  assert.equal(pageFromPath("/"), 1);
  assert.equal(pageFromPath("/jobs/acme/1"), 1);
});

test("sorts roles by posting date, newest first and undated last", () => {
  const roles = groupRoles([
    job({ id: "a/1", title: "A", postedAt: "2026-10-01T00:00:00Z" }),
    job({ id: "b/1", title: "B", companySlug: "beta", company: "Beta", postedAt: null }),
    job({ id: "c/1", title: "C", companySlug: "gamma", company: "Gamma", postedAt: "2026-11-01T00:00:00Z" }),
  ]);
  assert.deepEqual(sortByPosted([...roles].reverse()).map((r) => r.title), ["C", "A", "B"]);
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
});

test("keeps the date sort in the URL", () => {
  assert.equal(filtersHref({ place: "Remote", sort: "newest" }), "/?place=Remote&sort=newest");
  assert.equal(filtersFromSearch("?sort=newest").sort, "newest");
  assert.equal(filtersFromSearch("?sort=bogus").sort, undefined);
});

test("new-only pagination starts at page one with separate restored list state", () => {
  assert.equal(roleListKey({}, 3), "/@3");
  assert.equal(roleListKey({}, 3, true), "/@1:new");
  assert.equal(roleListKey({}, 1, true), roleListKey({}, 3, true));
  assert.notEqual(roleListKey({}, 1), roleListKey({}, 1, true));
  for (const f of [{ place: "Remote" }, { company: "acme" }, { q: "engineer" }, { sort: "newest" as const }]) {
    assert.equal(roleListKey(f, 3), `${filtersHref(f)}@1`);
    assert.equal(roleListKey(f, 3, true), `${filtersHref(f)}@1:new`);
  }
});

test("filtering new keys before pagination keeps unseen roles beyond the first page reachable", () => {
  const roles = groupRoles(Array.from({ length: 250 }, (_, i) => job({
    id: `company${i}/1`,
    company: `Company ${String(i).padStart(3, "0")}`,
    companySlug: `company${i}`,
  })));
  const pages = paginate(groupByCompany(roles));
  const newKeys = new Set([pages[0][0].roles[0].key, pages[2][0].roles[0].key]);
  const matching = filterRoles(roles, { q: "engineer" }).filter((r) => newKeys.has(r.key));
  const newPages = paginate(groupByCompany(matching));
  assert.equal(newPages.length, 1);
  assert.deepEqual(new Set(newPages.flat().flatMap((g) => g.roles.map((r) => r.key))), newKeys);
});
