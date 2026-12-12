const productionHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;

/** Absolute origin shared by canonical URLs, the sitemap and robots.txt. */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ?? (productionHost ? `https://${productionHost}` : "https://www.forwarddeployed.fun")
).replace(/\/+$/, "");
