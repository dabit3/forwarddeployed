"use client";

import type { Company } from "@/lib/ats";
import { countBy, filterRoles, type Filters, type Role } from "@/lib/roles";
import FilterLink from "./FilterLink";
import PlacePicker from "./PlacePicker";
import RemoteFilter from "./RemoteFilter";
import SearchBox from "./SearchBox";

/** Phone layout: search and two dropdowns pinned to the top instead of the long place and company lists. */
export default function MobileBar({
  roles,
  companies,
  filters,
  onSelect,
  query,
  onSearch,
}: {
  roles: Role[];
  companies: Pick<Company, "slug" | "name">[];
  filters: Filters;
  onSelect: (f: Filters) => void;
  query: string;
  onSearch: (q: string) => void;
}) {
  const places = countBy(filterRoles(roles, { ...filters, place: undefined }), (r) => r.places, filters.place);

  const names = new Map(companies.map((c) => [c.slug, c.name]));
  const companyCounts = countBy(filterRoles(roles, { ...filters, company: undefined }), (r) => [r.companySlug], filters.company);
  const companyList = companyCounts
    .map(([slug, n]) => ({ slug, n, name: names.get(slug) ?? slug }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));

  return (
    <>
      <div className="mobile-head">
        <FilterLink to={{}} onSelect={onSelect}>
          <h1>
            <span>Forward Deployed</span>
            Engineering roles, nothing else
          </h1>
        </FilterLink>
      </div>
      <div className="mobile-bar">
        <div className="mobile-search">
          <SearchBox value={query} onSearch={onSearch} />
          <RemoteFilter roles={roles} filters={filters} onSelect={onSelect} />
        </div>
        <div className="pickers">
          <PlacePicker places={places} filters={filters} onSelect={onSelect} mobile />
          <select
            aria-label="Company"
            value={filters.company ?? ""}
            onChange={(e) => onSelect({ ...filters, company: e.target.value || undefined })}
          >
            <option value="">All companies</option>
            {companyList.map(({ slug, n, name }) => (
              <option key={slug} value={slug}>
                {name} ({n})
              </option>
            ))}
          </select>
        </div>
      </div>
    </>
  );
}
