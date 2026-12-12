import type { Metadata } from "next";
import { isCountry, isKnownCity, normalizePlace, type Job } from "./ats.ts";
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

function postingLocation(job: Job) {
  const countries = job.places.filter(isCountry);
  if (countries.length !== 1 || /[;|/•]|\bor\b/i.test(job.location)) return null;
  const [country] = countries;
  if (job.remote) {
    // A city or a narrower region is not permission to work anywhere in its country.
    if (job.workplace && !job.workplace.startsWith("Remote")) return null;
    const region = job.location.replace(/^remote\s*(?:in\s+(?:the\s+)?|[-–,]\s*)|\s*[-–]\s*remote$/i, "");
    if (/[,()]/.test(region) || normalizePlace(region) !== country) return null;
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
  if (!job.company.trim() || !job.title.trim() || !job.postedAt || job.postedAtIsUpdate) return null;
  if (!/^https?:\/\//i.test(job.url) || !URL.canParse(job.url)) return null;
  if (!html.replace(/<[^>]*>|&nbsp;/gi, "").trim()) return null;
  const date = new Date(job.postedAt);
  if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now()) return null;
  const location = postingLocation(job);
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
