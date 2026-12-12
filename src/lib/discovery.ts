import { isInvestorBoard, parseBoardUrl, type Company } from "./ats.ts";
import type { CompanyRegistryEntry } from "./company-registry.ts";

export interface Found {
  company: string;
  url: string;
}

function boardKey({ ats, slug }: { ats: string; slug: string }): string {
  return `${ats}:${slug.toLowerCase()}`;
}

export function discoveryCandidates(postings: Found[], registry: CompanyRegistryEntry[]): Company[] {
  const seen = new Set(registry.map(boardKey));
  const candidates: Company[] = [];

  for (const { company, url } of postings) {
    const board = parseBoardUrl(url);
    if (!board || isInvestorBoard(board.slug) || isInvestorBoard(company)) continue;
    const id = boardKey(board);
    if (seen.has(id)) continue;

    seen.add(id);
    const name = company.replace(/,?\s+(Inc\.?|GmbH|Corporation|Corp\.?|LLC|Ltd\.?)$/i, "").trim();
    candidates.push({ ...board, name });
  }

  return candidates;
}
