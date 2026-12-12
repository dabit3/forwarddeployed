import type { Company } from "./ats.ts";

export type CompanyRegistryEntry = Company & { rejectionReason?: string };

export function activeCompanies(registry: CompanyRegistryEntry[]): Company[] {
  return registry.filter((entry) => entry.rejectionReason === undefined);
}
