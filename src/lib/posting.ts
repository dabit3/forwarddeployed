import type { Metadata } from "next";
import { decodeEntities, isCountry, isKnownCity, normalizePlace, type Job } from "./ats.ts";
import { postingHref } from "./roles.ts";
import { SITE_URL } from "./site.ts";

export function workplaceLabel(job: Job) {
  return job.workplace ?? (job.remote ? "Remote available" : null);
}

function blockText(block: string) {
  return decodeEntities(block.replace(/<br\b[^>]*>/gi, " ").replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}

function* descriptionBlocks(html: string) {
  for (const block of html.split(/(<h[34]\b[^>]*>.*?<\/h[34]>)|<\/?(?:p|li|blockquote)\b[^>]*>/is)) {
    if (!block) continue;
    const text = blockText(block);
    const bold = /^(?:\s|<br\b[^>]*>)*<(?:strong|b)>(.*?)<\/(?:strong|b)>/is.exec(block)?.[1];
    const level = /^<h([34])\b(?: data-source-level="([1-6])")?/i.exec(block);
    if (text) yield { text, heading: Number(level?.[2] ?? level?.[1] ?? 0), label: bold && blockText(bold) };
  }
}

const percentage = /^(?:100|\d{1,2})(?:%? *(?:[-–—]|to) *(?:100|\d{1,2}))? *(?:%|percent)/;
const interval = /^(?:(?:once|twice) )?every (?:\d+(?: *(?:[-–—]|to) *\d+)? )?(?:day|week|month|quarter|year)s?/;
const frequency = /^(?:(?:once|twice|\d+ (?:days?|times?)) (?:a|per|each) (?:week|month|quarter|year)|weekly|monthly|quarterly|annually)/;

function travelTerms(statement: string) {
  const text = statement.toLowerCase().replace(/\.$/, "");
  if (/^(?:no travel (?:is )?required|travel is not required)$/.test(text)) return text;
  const terms =
    /^(?:willing(?:ness)? to|ability to|(?:you )?must(?: be (?:willing|able) to)?|you(?:['’]ll| will)) travel (.+)$/.exec(text)?.[1] ??
    /^this (?:role|position) (?:also )?(?:requires|will require) travel (.+)$/.exec(text)?.[1] ??
    /^this (?:role|position) requires (.+) travel$/.exec(text)?.[1] ??
    /^travel(?: (?:is )?(?:expected|required)|(?: requirements?)?:) (.+)$/.exec(text)?.[1] ??
    /^travel (.+?) (?:is )?(?:required|expected)$/.exec(text)?.[1] ??
    /^(.+?) travel (?:is )?(?:required|expected)$/.exec(text)?.[1];
  if (!terms || /\b(?:optional|preferred|not|if|may|might|could)\b/.test(terms)) return null;
  const value = terms.replace(/^(?:(?:up to|at least|about|around|approximately|roughly) |~ ?)/, "");
  const amount = percentage.exec(value) ?? interval.exec(value) ?? frequency.exec(value);
  if (!amount) return null;
  const tail = value.slice(amount[0].length)
    .replace(/^ of (?:(?:the|your) )?time/, "")
    .replace(/\. varies by [a-z ,&-]+$/, "")
    .replace(/ (?:required|as needed|\(as needed\))$/, "");
  if (tail && !/^ (?:to|for|within) [a-z &-]*\b(?:customers?|clients?|sites?|field|offices?|country)\b[a-z &-]*$/.test(tail)) return null;
  return terms;
}

/** Quote a complete requirement from this posting, never just a number near "travel". */
export function travelExpectation(html: string): string | null {
  const roleLabel = /^(?:(?:minimum |required |basic |key )?(?:requirements|qualifications|responsibilities)|required|about the role|work arrangements?|what we (?:look for|value|require)|what we['’]re looking for|what you(?:['’]ll)? (?:do|bring|need)):?$/i;
  const example = /\b(?:examples?|sample|illustrative|hypothetical|(?:day|week) in the life|(?:another|other|previous) roles?)\b|\be\.g\.[,:]?$/i;
  const optional = /\b(?:preferred|optional|nice[ -]to[ -]haves?)\b/i;
  const benefit = /\b(?:benefits?|perks?|rewards?|allowances?|reimbursement|expenses?|insurance|discounts?|what we offer)\b/i;
  let exclusion: { level: number; illustrative: boolean; ambiguous: boolean } | undefined;
  let match: { statement: string; terms: string } | undefined;
  for (const { text, heading, label } of descriptionBlocks(html.replace(/<blockquote>.*?<\/blockquote>/gis, "<p></p>"))) {
    const mentionsTravel = /\btravel\b/i.test(text);
    const travelLabel = /^travel(?: requirements?)?:?$/i.test(text);
    const mixed = mentionsTravel && /[.!?;] |\btravel\b.*\btravel\b/i.test(text);
    const travelBenefit = !mixed && /\btravel (?:insurance|expenses?|allowances?|reimbursement|discounts?)\b/i.test(text);
    if (exclusion) {
      if (heading && heading <= exclusion.level) {
        if (roleLabel.test(text)) exclusion = undefined;
        else exclusion.ambiguous = true;
      } else if (!heading) {
        // An unranked label may signal a conflict. Inline emphasis and benefit
        // names like "Travel insurance" aren't section boundaries.
        const standalone = label && (text === label || text === label + ":") && !benefit.test(label);
        if (standalone || (label && roleLabel.test(label)) || (!exclusion.illustrative && roleLabel.test(text))) {
          exclusion.ambiguous = true;
        }
      }
      if (exclusion?.ambiguous && mentionsTravel && !travelLabel && !travelBenefit) return null;
      continue;
    }
    if (travelLabel) continue;
    const illustrative = example.test(text);
    const marker = optional.exec(text) ?? benefit.exec(text);
    if (illustrative || marker || (mentionsTravel && /\be\.g\./i.test(text))) {
      // ATS descriptions also use plain paragraphs for section labels and list introductions.
      const sectionLabel = marker && (text === marker[0] + "." || (!/[.!?\d]/.test(text) &&
        (marker.index === 0 || text.endsWith(marker[0]) || /\bincludes?$/i.test(text))));
      if (heading || sectionLabel || text.endsWith(":") || (illustrative && !mentionsTravel)) {
        exclusion = { level: heading || 6, illustrative, ambiguous: false };
      } else if (mentionsTravel) {
        // Only ignore an isolated example or travel benefit, not a mixed paragraph with another limit.
        if (mixed || (!illustrative && !travelBenefit)) return null;
      }
      continue;
    }
    if (!mentionsTravel) continue;

    // An unrecognized travel statement may set a different limit, even in a location line.
    const statement = text.split(/(?<=\.) (?!Varies by )/i).at(-1)!;
    if (heading || statement.length > 110 || /\btravel\b/i.test(text.slice(0, -statement.length))) return null;
    const terms = travelTerms(statement);
    if (!terms || (match && terms !== match.terms)) return null;
    match ??= { statement, terms };
  }
  return match?.statement ?? null;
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
  for (const { text, heading } of descriptionBlocks(html)) {
    (heading ? headings : paragraphs).push(text);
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
