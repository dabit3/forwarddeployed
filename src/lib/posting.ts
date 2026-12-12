import type { Metadata } from "next";
import { decodeEntities, isCountry, isKnownCity, normalizePlace, type Job } from "./ats.ts";
import { postingHref } from "./roles.ts";
import { SITE_URL } from "./site.ts";

export function workplaceLabel(job: Job) {
  return job.workplace ?? (job.remote ? "Remote available" : null);
}

export function postingMetadata(job: Job): Metadata {
  const role = `${job.title} at ${job.company}`;
  const title = `${role} · Forward Deployed`;
  const workplace = workplaceLabel(job);
  const redundant = workplace === job.location ||
    ((workplace === "Remote" || workplace === "Remote available") && /\bremote\b/i.test(job.location));
  const description = [role, job.location, redundant ? null : workplace, job.compensation]
    .filter(Boolean).join(" · ");
  const url = SITE_URL + postingHref(job);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: "Forward Deployed", type: "website" },
    twitter: { card: "summary", title, description },
  };
}

function postingLocation(job: Job, paragraphs: string[], headings: string[]) {
  const countries = job.places.filter(isCountry);
  if (countries.length !== 1 || /[;|/•]|\bor\b/i.test(job.location)) return null;
  const [country] = countries;
  if (job.remote) {
    // A city or a narrower region is not permission to work anywhere in its country.
    if (job.workplace && !job.workplace.startsWith("Remote")) return null;
    const region = job.location.replace(/^remote\s*(?:in\s+(?:the\s+)?|[-–,]\s*)|\s*[-–]\s*remote$/i, "");
    if (/[,()]/.test(region) || normalizePlace(region) !== country) return null;
    // A board label like "Remote - India" can still require living in a particular city.
    const name = country === "United Kingdom" ? "United Kingdom|U\\.?K" :
      country === "United States" ? "United States|U\\.?S(?:\\.?A)?" : country;
    // Require a complete statement, not "not fully remote" or "in the US Pacific Northwest".
    const nationwide = new RegExp(
      "(?:^|[.!?] )(?:this (?:role|position|job) is )?(?:fully remote|100% remote|remote(?:ly)? from anywhere) " +
      `(?:in|across|within) (?:the )?(?:${name})(?:$|[.!](?: |$))`, "i",
    );
    // A residence requirement anywhere in the description takes precedence over a remote headline.
    const residence = /\b(?:based|located|resid(?:e|ing)|liv(?:e|ing)) (?:in|within|near|around|close to)\b|\b(?:commuting distance|(?:residents?|applicants?|candidates?) only)\b/i;
    // Don't depend on the subject of a restriction: "Limited to London" may stand alone.
    const limit = /\b(?:restricted|limited) to\b/i;
    const unrelatedLimit = /\b(?:not|(?:benefits?|reimbursement|compensation|expenses?) (?:is|are)) (?:restricted|limited) to\b/gi;
    if (!paragraphs.some((text) => nationwide.test(text))) return null;
    if ([...headings, ...paragraphs].some((text) => residence.test(text) || limit.test(text.replace(unrelatedLimit, "")))) return null;
    return {
      jobLocationType: "TELECOMMUTE",
      applicantLocationRequirements: { "@type": "Country", name: country },
    };
  }

  // Filter aliases can merge nearby cities. Only publish a locality the employer named.
  const [city, ...rest] = job.location.split(",").map((part) => part.trim());
  if (!job.places.includes(city) || !isKnownCity(city)) return null;
  if (rest.some((part) => isKnownCity(part) && part !== city)) return null;
  return {
    jobLocation: {
      "@type": "Place",
      address: { "@type": "PostalAddress", addressLocality: city, addressCountry: country },
    },
  };
}

/** Only for active board entries, using the same sanitized description shown on the page. */
export function postingJsonLd(job: Job, html: string): string | null {
  if (!job.company.trim() || !job.title.trim() || !job.firstPublishedAt) return null;
  if (!/^https?:\/\//i.test(job.url) || !URL.canParse(job.url)) return null;
  // Headings can contain restrictions, but don't establish eligibility on their own.
  const paragraphs: string[] = [];
  const headings: string[] = [];
  for (const block of html.split(/(<h[34]\b[^>]*>.*?<\/h[34]>)|<\/?(?:p|li|blockquote)\b[^>]*>/is)) {
    if (!block) continue;
    const text = decodeEntities(block.replace(/<br\b[^>]*>/gi, " ").replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
    if (text) (/^<h[34]\b/i.test(block) ? headings : paragraphs).push(text);
  }
  if (!paragraphs.length) return null;
  const date = new Date(job.firstPublishedAt);
  if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now()) return null;
  const location = postingLocation(job, paragraphs, headings);
  if (!location) return null;

  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: job.title,
    description: html,
    datePosted: date.toISOString(),
    hiringOrganization: { "@type": "Organization", name: job.company },
    url: SITE_URL + postingHref(job),
    ...location,
  }).replace(/</g, "\\u003c");
}
