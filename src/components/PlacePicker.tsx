"use client";

import { useRef, useState } from "react";
import { matchingPlaces, type Filters } from "@/lib/roles";
import FilterLink from "./FilterLink";

export default function PlacePicker({ places, filters, onSelect, mobile }: {
  places: [string, number][];
  filters: Filters;
  onSelect?: (f: Filters) => void;
  mobile?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const matches = query === null ? [] : matchingPlaces(places, query);
  const selected = places.find(([p]) => p === filters.place);
  const label = selected ? `${selected[0]} (${selected[1]})` : "Everywhere";

  function choose(next: Filters) {
    dialog.current?.close();
    onSelect?.(next);
  }

  function option(place?: string, count?: number) {
    return (
      <FilterLink key={place ?? ""} to={{ ...filters, place }} current={filters.place === place} onSelect={onSelect ? choose : undefined}>
        {place ?? "Everywhere"} {count !== undefined && <small>{count} {count === 1 ? "role" : "roles"}</small>}
      </FilterLink>
    );
  }

  return (
    <div className="place-picker">
      <button
        type="button"
        className="place-trigger"
        aria-label={mobile ? `Place: ${label}` : undefined}
        aria-haspopup="dialog"
        onClick={() => {
          setQuery("");
          dialog.current?.showModal();
        }}
      >
        {mobile ? label : "Find a place"}
      </button>
      <dialog ref={dialog} aria-label="Choose a place" onClose={() => setQuery(null)}>
        <div className="search">
          <input
            type="search"
            aria-label="Search places"
            placeholder="Search places"
            value={query ?? ""}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <p role="status">{matches.length} {matches.length === 1 ? "place" : "places"}</p>
        <div className="place-options" key={query}>
          {!query && option()}
          {matches.map(([place, n]) => option(place, n))}
        </div>
      </dialog>
    </div>
  );
}
