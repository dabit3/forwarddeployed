import { createHash } from "node:crypto";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import sanitizeHtml from "sanitize-html";
import companiesData from "../../data/companies.json";
import { fetchBoard, fetchGreenhouseDescription, resolveApplyUrl, type Company, type Job } from "./ats";
import { TransientError } from "./ats-request";
import { activeCompanies, type CompanyRegistryEntry } from "./company-registry";
import { assertSnapshotCoverage, boardForPosting, HISTORY_HOURS, HOUR, IncompleteSnapshotError, recoverBoards, type Board, type Snapshot } from "./snapshot";
import { companyAliases, groupRoles, postingHref, roleTitleKey } from "./roles";

export const REVALIDATE_SECONDS = HOUR / 1000;
const CONCURRENCY = 16;

export const companies = activeCompanies(companiesData as CompanyRegistryEntry[]);
const aliases = companyAliases(companies);

export function getCompany(slug: string): Company | undefined {
  return companies.find((c) => c.slug === slug);
}

// Keep large Ashby and Lever descriptions out of the shared index.
function getBoard(company: Company): Promise<Job[]> {
  return unstable_cache(() => fetchBoard(company), ["board-v10-workplace", company.ats, company.slug], {
    revalidate: REVALIDATE_SECONDS,
    tags: ["jobs"],
  })();
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

async function readBoard(company: Company): Promise<Board> {
  try {
    const missingContext: string[] = [];
    let permanentContextError: true | undefined;
    const jobs = company.ats === "greenhouse"
      ? await fetchBoard(company, (id, transient) => {
          if (transient) missingContext.push(id);
          else permanentContextError = true;
        })
      : await getBoard(company);
    return {
      jobs: jobs.map((job) => ({ ...job, descriptionHtml: undefined })),
      missingContext: missingContext.length ? missingContext : undefined,
      permanentContextError,
    };
  } catch (err) {
    console.error(`board ${company.ats}/${company.slug} failed:`, err instanceof Error ? err.message : err);
    return { jobs: [], unavailable: err instanceof TransientError };
  }
}

async function buildSnapshot(): Promise<Snapshot> {
  const createdAt = Date.now();
  const boards = await mapPool(companies, CONCURRENCY, readBoard);
  const snapshot = { createdAt, boards: Object.fromEntries(companies.map((c, i) => [c.slug, boards[i]])) };
  assertSnapshotCoverage(snapshot);
  return snapshot;
}

// The cache now holds classified postings, not serialized roles. Bump the snapshot
// and board versions when matching changes; role shape changes need no migration.
const COMPANIES_KEY = createHash("sha1").update(JSON.stringify(companies)).digest("hex").slice(0, 12);
const builds = new Map<number, Promise<Snapshot>>();

function readHour(hour: number, historical = false) {
  return unstable_cache(async () => {
    // A missing historical entry must not trigger another round of ATS requests.
    if (historical) return null;
    let build = builds.get(hour);
    if (!build) {
      build = buildSnapshot().finally(() => builds.delete(hour));
      builds.set(hour, build);
    }
    return build;
  }, ["postings-v17-workplace", COMPANIES_KEY, String(hour)], {
    revalidate: REVALIDATE_SECONDS * (HISTORY_HOURS + 1),
    tags: ["jobs"],
  })();
}

// Read history outside unstable_cache: Next bypasses nested cache reads. Never
// write recovered jobs back with a fresh timestamp, even after repeated errors.
const getBoards = cache(async () => {
  const hour = Math.floor(Date.now() / HOUR);
  const current = await readHour(hour).catch((error: unknown) => {
    if (error instanceof IncompleteSnapshotError) return error.snapshot;
    throw error;
  });
  if (!current) throw new Error("Missing current job snapshot");
  const boards = await recoverBoards(current, (ago) => readHour(hour - ago, true));
  return { boards, current };
});

const getCatalog = cache(async () => {
  const { boards, current } = await getBoards();
  assertSnapshotCoverage({ createdAt: current.createdAt, boards });
  return { current, postings: Object.values(boards).flatMap((board) => board.jobs) };
});

/** Every posting with its own detail page, including each city of a folded role. */
export const getPostings = cache(async () => (await getCatalog()).postings);

export const getRoleSnapshot = cache(async () => {
  const { current, postings } = await getCatalog();
  const boards = Object.entries(current.boards);
  const unavailableBoards: string[] = [];
  const incompleteCompanies: string[] = [];
  for (const [slug, board] of boards) {
    const company = aliases.get(slug) ?? slug;
    if (board.unavailable === false) unavailableBoards.push(company);
    else if (board.unavailable || board.missingContext?.length || board.permanentContextError) incompleteCompanies.push(company);
  }
  // Only flag older listings that made it into the index, not every failed lookup.
  const olderPostings = postings.filter((job) => {
    const board = current.boards[job.companySlug];
    return board.unavailable || board.missingContext?.includes(job.id);
  }).map(postingHref);
  return {
    roles: groupRoles(postings, aliases),
    freshness: { createdAt: current.createdAt, boardCount: boards.length, unavailableBoards, olderPostings, incompleteCompanies },
  };
});

export const getRoles = cache(async () => (await getRoleSnapshot()).roles);

async function getDescription(company: Company, id: string) {
  if (company.ats !== "greenhouse") {
    const board = await getBoard(company);
    return board.find((j) => j.id === `${company.slug}/${id}`)?.descriptionHtml;
  }
  return unstable_cache(() => fetchGreenhouseDescription(company, id), ["gh-desc-v1", company.slug, id], {
    revalidate: REVALIDATE_SECONDS * 6,
  })();
}

function clean(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ["p", "br", "ul", "ol", "li", "strong", "b", "em", "i", "a", "h3", "h4", "blockquote"],
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: {
      h1: "h3",
      h2: "h3",
      h5: "h4",
      h6: "h4",
      div: "p",
      a: sanitizeHtml.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer" }),
    },
    exclusiveFilter: (frame) => ["p", "li", "h3", "h4", "strong", "b"].includes(frame.tag) && !frame.text.trim() && !frame.mediaChildren.length,
  });
}

export interface PostingDetail {
  job: Job;
  html: string;
  siblings: Job[];
}

export const getPosting = cache(async (companySlug: string, id: string): Promise<PostingDetail | null> => {
  const company = getCompany(companySlug);
  if (!company) return null;
  const { boards, current } = await getBoards();
  const jobId = `${companySlug}/${id}`;
  const board = await boardForPosting(jobId, boards[companySlug], current.boards[companySlug], () => readBoard(company));
  const job = board.find((j) => j.id === jobId);
  if (!job) return null;
  const raw = await getDescription(company, id).catch(() => undefined);
  const key = roleTitleKey(job.title);
  const siblings = board.filter((j) => j.id !== job.id && roleTitleKey(j.title) === key);
  return { job: { ...job, url: resolveApplyUrl(company, job) }, html: raw ? clean(raw) : "", siblings };
});
