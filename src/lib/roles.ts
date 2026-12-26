import { isCountry, normalizedTitle, searchPlaceAlias, splitPlaces, type Company, type Job } from "./ats.ts";

export interface Role {
  key: string;
  title: string;
  company: string;
  /** Canonical company filter slug, not necessarily the posting's board slug. */
  companySlug: string;
  places: string[];
  /** Don't fold accents when the same city key has conflicting countries. */
  distinctPlaces?: string[];
  remote: boolean;
  postedAt: string | null;
  /** Detail page of the posting whose date is shown. */
  href: string;
  postings: RolePosting[];
}

interface RolePosting {
  places: string[];
  displayPlaces?: string[];
  remote: boolean;
  postedAt: string | null;
  href: string;
  text: string;
  locationWords: string[];
}

function locationKey(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

// Match whole labels. Combining marks in other scripts can be distinct letters.
function cityKey(place: string): string {
  return place.normalize("NFD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1").toLowerCase();
}

// Prefer the accented spelling from the full board, even when only one employer is selected.
function indexPlaces(roles: Role[]) {
  const exact = new Map<string, string>();
  const cities = new Map<string, string>();
  for (const { places, distinctPlaces } of roles) {
    for (const place of places) {
      const lower = place.normalize().toLowerCase();
      exact.set(lower, place);
      const key = cityKey(place);
      if (key === "remote" || isCountry(key) || distinctPlaces?.includes(place)) continue;
      const current = cities.get(key);
      if (!current || (current.toLowerCase() === key && lower !== key)) cities.set(key, place);
    }
  }
  return { cities, exact };
}

// All picker counts and posting filters share the same immutable board snapshot.
const placeIndexes = new WeakMap<Role[], ReturnType<typeof indexPlaces>>();

function placeLabel(roles: Role[], place: string): string {
  let index = placeIndexes.get(roles);
  if (!index) {
    index = indexPlaces(roles);
    placeIndexes.set(roles, index);
  }
  return index.cities.get(cityKey(place)) ?? index.exact.get(place.normalize().toLowerCase()) ?? place;
}

function locationWords(text: string): string[] {
  return locationKey(text).match(/[\p{L}\p{N}]+/gu) ?? [];
}

export type Sort = "newest";

export interface Filters {
  place?: string;
  remote?: boolean;
  company?: string;
  q?: string;
  /** Unset lists roles under their companies, A-Z. */
  sort?: Sort;
}

function titleKey(title: string): string {
  return title.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Titles that differ only in punctuation ("Engineer - Startups", "Engineer, Startups") are one role. */
export function roleTitleKey(title: string): string {
  return title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function postedTime(r: { postedAt: string | null }): number {
  const t = r.postedAt ? Date.parse(r.postedAt) : NaN;
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

/** Most recently posted first; roles without a date go last. */
export function sortByPosted(roles: Role[]): Role[] {
  return [...roles].sort((a, b) => postedTime(b) - postedTime(a) || a.title.localeCompare(b.title));
}

function postingSummary(postings: RolePosting[]): Pick<Role, "href" | "postedAt"> {
  const { href, postedAt } = postings.reduce((latest, posting) =>
    postedTime(posting) > postedTime(latest) ? posting : latest,
  );
  return { href, postedAt };
}

function postingDisplayPlaces(job: Job, onCity: (place: string, country: string) => void): string[] {
  if (!job.location) return localPlaces(job.places);
  const explicit = new Set(splitPlaces([job.location], job.remote, false, onCity).map((p) => p.toLowerCase()));
  const matched = job.places.filter((p) => explicit.has(p.toLowerCase()));
  return matched.length ? matched : localPlaces(job.places);
}

/** The first registered board for a company supplies its filter slug. */
export function companyAliases(boards: Pick<Company, "slug" | "name">[]): ReadonlyMap<string, string> {
  const slugsByName = new Map<string, string>();
  const aliases = new Map<string, string>();
  for (const { name, slug } of boards) {
    const canonical = slugsByName.get(name);
    if (canonical === undefined) slugsByName.set(name, slug);
    else aliases.set(slug, canonical);
  }
  return aliases;
}

/** Companies often post one listing per city; fold those into a single role. */
export function groupRoles(jobs: Job[], aliases?: ReadonlyMap<string, string>): Role[] {
  const roles = new Map<string, Omit<Role, "href" | "postedAt">>();
  // Capture each city's own country before splitPlaces flattens multi-location postings.
  const countries = new Map<string, string | null>();
  function recordCountry(place: string, country: string) {
    const key = cityKey(place);
    const previous = countries.get(key);
    countries.set(key, previous === undefined || previous === country ? country : null);
  }
  for (const job of jobs) {
    const group = `${job.companySlug}:${roleTitleKey(job.title)}`;
    const posting: RolePosting = {
      places: [...job.places],
      displayPlaces: postingDisplayPlaces(job, recordCountry),
      remote: job.remote,
      postedAt: job.postedAt,
      href: postingHref(job),
      text: `${job.title} ${job.company} ${job.team ?? ""}`.toLowerCase(),
      locationWords: locationWords(`${job.location} ${job.places.join(" ")}`),
    };
    const role = roles.get(group);
    if (!role) {
      roles.set(group, {
        // Keep the exact-title key so visitors' saved "seen" roles still match.
        key: `${job.companySlug}:${titleKey(job.title)}`,
        title: job.title,
        company: job.company,
        companySlug: aliases?.get(job.companySlug) ?? job.companySlug,
        places: [...job.places],
        remote: job.remote,
        postings: [posting],
      });
      continue;
    }
    // Searching the shown title must still match this posting's cities.
    posting.text += ` ${role.title.toLowerCase()}`;
    role.postings.push(posting);
    role.remote ||= job.remote;
    for (const p of job.places) if (!role.places.includes(p)) role.places.push(p);
  }
  return sortByPosted(
    [...roles.values()].map((r) => {
      const distinct = r.places.filter((p) => countries.get(cityKey(p)) === null);
      if (distinct.length) r.distinctPlaces = distinct;
      return { ...r, ...postingSummary(r.postings) };
    }),
  );
}

function searchTerm(word: string, index: number, words: string[]): (posting: RolePosting, company: string) => boolean {
  const token = word.replace(/^[("']+|[.,)"']+$/g, "").replaceAll(".", "");
  if (token === "remote") return (p) => p.remote;
  if (token === "fde") return (p) => /\bfds?es?\b|\bforward ?deployed\b/.test(normalizedTitle(p.text));
  if (token === "fdse") return (p) => /\bfdses?\b|\bforward ?deployed software\b/.test(normalizedTitle(p.text));
  const alias = searchPlaceAlias(token);
  if (alias) {
    const geography = locationWords(alias);
    const indexed = isCountry(alias);
    // A company suffix in "Agile Robots SE" isn't a request for Sweden.
    const suffix = index > 0 ? ` ${words[index - 1]} ${token}` : undefined;
    return (p, company) => {
      if (suffix && ` ${company.toLowerCase()}`.endsWith(suffix)) return true;
      if (token === "sf" || token === "nyc") {
        return p.locationWords.includes(token) ||
          p.locationWords.some((part, i) => part === geography[0] && p.locationWords[i + 1] === geography[1]);
      }
      // Prefer indexed countries over loose words in a state like New Mexico.
      if (indexed) return p.places.includes(alias);
      return geography.every((part) => p.locationWords.includes(part));
    };
  }
  const parts = locationWords(word);
  return (p) => p.text.includes(word) || (parts.length > 0 && parts.every((part) => p.locationWords.includes(part)));
}

export function filterRoles(roles: Role[], f: Filters): Role[] {
  const legacyRemote = f.place?.toLowerCase() === "remote";
  const placeFilter = f.place && !legacyRemote ? placeLabel(roles, f.place) : undefined;
  const remote = f.remote || legacyRemote;
  // Lowercase prepositions before another term aren't country codes ("FDE in London").
  const terms = (f.q ?? "").normalize("NFKC").replace(/\b(?:in|at|to)\s+(?=\S)/g, "")
    .toLowerCase().split(/[\s\p{Pd}]+/u).filter(Boolean).map(searchTerm);
  let narrowed = false;
  const result = roles.flatMap((r) => {
    if (f.company && r.companySlug !== f.company) return [];
    if (!placeFilter && !remote && !terms.length) return [r];
    const postings = r.postings.filter((p) => {
      if (remote && !p.remote) return false;
      if (placeFilter && !p.places.some((place) => placeLabel(roles, place) === placeFilter)) return false;
      return terms.every((matches) => matches(p, r.company));
    });
    if (!postings.length) return [];
    if (postings.length === r.postings.length) return [r];
    narrowed = true;
    return [{
      ...r,
      postings,
      places: [...new Set(postings.flatMap((p) => p.places))],
      remote: postings.some((p) => p.remote),
      ...postingSummary(postings),
    }];
  });
  return narrowed ? sortByPosted(result) : result;
}

export function filtersHref(f: Filters): string {
  const p = new URLSearchParams();
  if (f.place) p.set("place", f.place);
  if (f.remote) p.set("remote", "1");
  if (f.company) p.set("company", f.company);
  if (f.q) p.set("q", f.q);
  if (f.sort) p.set("sort", f.sort);
  const qs = p.toString();
  return qs ? `/?${qs}` : "/";
}

export function filtersFromSearch(search: string, roles: Role[] = [], aliases?: ReadonlyMap<string, string>): Filters {
  const p = new URLSearchParams(search);
  const one = (k: string) => p.get(k)?.trim() || undefined;
  let place = one("place") ?? one("location");
  const legacyRemote = place?.toLowerCase() === "remote";
  if (legacyRemote) place = undefined;
  if (place) place = placeLabel(roles, place);
  const company = one("company");
  const filters: Filters = { place, company: company && (aliases?.get(company) ?? company), q: one("q") };
  if (legacyRemote || one("remote") === "1") filters.remote = true;
  if (one("sort") === "newest") filters.sort = "newest";
  return filters;
}

export function countBy(roles: Role[], keys: (r: Role) => string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const r of roles) for (const k of keys(r)) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function countPlaces(roles: Role[], matching = roles): [string, number][] {
  return countBy(matching, (r) => [...new Set(r.places.map((p) => placeLabel(roles, p)))]);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${d.getUTCFullYear()}`;
}

export function summarizePlaces(places: string[], max = 3): string {
  const shown = places.slice(0, max).join(", ");
  return places.length > max ? `${shown} +${places.length - max}` : shown;
}

/** Cities ahead of the countries derived from them, for short summaries. */
export function localPlaces(places: string[]): string[] {
  const seen = new Set<string>();
  const unique = places.filter((p) => !seen.has(p.toLowerCase()) && seen.add(p.toLowerCase()));
  const local = unique.filter((p) => !isCountry(p));
  return local.some((p) => p !== "Remote") ? local : unique;
}

/** Display places for a role: drops countries derived from cities while keeping explicit country postings. */
export function rolePlaces(role: Pick<Role, "places" | "postings">): string[] {
  if (!role.postings.length) return localPlaces(role.places);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const posting of role.postings) {
    for (const place of posting.displayPlaces ?? localPlaces(posting.places)) {
      const key = place.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(place);
      }
    }
  }
  return out;
}

export function postingHref(p: { companySlug: string; id: string }): string {
  const jobId = p.id.slice(p.companySlug.length + 1);
  return `/jobs/${encodeURIComponent(p.companySlug)}/${encodeURIComponent(jobId)}`;
}

export interface CompanyGroup {
  slug: string;
  name: string;
  roles: Role[];
}

// Companies sorted A–Z; roles keep their input (newest-first) order.
export function groupByCompany(roles: Role[]): CompanyGroup[] {
  const groups = new Map<string, CompanyGroup>();
  for (const r of roles) {
    let g = groups.get(r.companySlug);
    if (!g) groups.set(r.companySlug, (g = { slug: r.companySlug, name: r.company, roles: [] }));
    g.roles.push(r);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}

/** Roles per page of the list, give or take: pages break between companies, never inside one. */
export const PAGE_SIZE = 100;

export function paginate(groups: CompanyGroup[], size = PAGE_SIZE): CompanyGroup[][] {
  const pages: CompanyGroup[][] = [];
  let page: CompanyGroup[] = [];
  let n = 0;
  for (const g of groups) {
    page.push(g);
    n += g.roles.length;
    if (n >= size) {
      pages.push(page);
      page = [];
      n = 0;
    }
  }
  if (page.length) pages.push(page);
  return pages;
}

/** The date-sorted list has no companies to break between, so its pages are plain runs of roles. */
export function chunk<T>(items: T[], size = PAGE_SIZE): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += size) pages.push(items.slice(i, i + size));
  return pages;
}

export function pageHref(page: number): string {
  return page > 1 ? `/page/${page}` : "/";
}

export function roleListKey(f: Filters, page: number, newOnly = false): string {
  return `${filtersHref(f)}@${newOnly || f.place || f.remote || f.company || f.q || f.sort ? 1 : page}${newOnly ? ":new" : ""}`;
}

export function pageFromPath(path: string): number {
  const m = /^\/page\/(\d+)\/?$/.exec(path);
  return m ? Number(m[1]) : 1;
}
