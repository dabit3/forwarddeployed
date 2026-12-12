import { filterRoles, type Filters, type Role } from "@/lib/roles";
import FilterLink from "./FilterLink";

export default function RemoteFilter({ roles, filters, onSelect }: {
  roles: Role[];
  filters: Filters;
  onSelect?: (f: Filters) => void;
}) {
  const remote = { ...filters, remote: true };
  const count = filterRoles(roles, remote).length;
  if (!onSelect) {
    return (
      <FilterLink to={remote} className="item">
        <span>Remote ({count})</span>
      </FilterLink>
    );
  }
  return (
    <label className="remote-filter">
      <input
        type="checkbox"
        checked={Boolean(filters.remote)}
        onChange={(e) => onSelect({ ...filters, remote: e.target.checked || undefined })}
      />
      Remote ({count})
    </label>
  );
}
