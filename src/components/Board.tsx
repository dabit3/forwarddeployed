"use client";

import Link from "next/link";
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Company } from "@/lib/ats";
import { debounceScrollSave, roleScrollTop, savedRoleList, type RoleListState } from "@/lib/scroll";
import {
  chunk,
  countBy,
  filterRoles,
  filtersFromSearch,
  filtersHref,
  formatDate,
  groupByCompany,
  pageFromPath,
  pageHref,
  paginate,
  postingPay,
  roleListKey,
  rolePlaces,
  sortByPosted,
  summarizePlaces,
  type Filters,
  type Role,
} from "@/lib/roles";
import FilterLink from "./FilterLink";
import Footer from "./Footer";
import MobileBar from "./MobileBar";
import { rememberResults } from "./ResultsLink";
import Sidebar from "./Sidebar";
import SkipLink from "./SkipLink";
import VisitNotice from "./VisitNotice";
import useVisitHighlights from "./useVisitHighlights";

type CompanyName = Pick<Company, "slug" | "name">;

function heading(f: Filters, companies: CompanyName[]): string {
  const company = f.company ? companies.find((c) => c.slug === f.company)?.name : undefined;
  let h = "Forward Deployed Engineers";
  if (company) h += ` at ${company}`;
  if (f.remote) h = `Remote ${h}`;
  if (f.place) h += ` in ${f.place}`;
  return h;
}

function RoleItem({ role, isNew, showCompany }: { role: Role; isNew?: boolean; showCompany?: boolean }) {
  const places = summarizePlaces(rolePlaces(role));
  const pay = postingPay(role);
  return (
    <li>
      <Link href={role.href} onNavigate={() => rememberResults(role.href)}>
        <span>
          {role.title}
          {isNew && <span className="new-mark">New</span>}
          {(places || showCompany) && (
            <span className="meta">{[showCompany && role.company, places].filter(Boolean).join(" · ")}</span>
          )}
          {pay && <span className="meta">{pay}</span>}
        </span>
        <span className="time">{formatDate(role.postedAt)}</span>
      </Link>
    </li>
  );
}

const WIDE = "(min-width: 1000px)";

function subscribeWide(onChange: () => void): () => void {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** Null while the server renders and during hydration, when both layouts are in the HTML. */
function useWide(): boolean | null {
  return useSyncExternalStore<boolean | null>(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => null,
  );
}

function readLocation(roles: Role[]) {
  const filters = filtersFromSearch(window.location.search, roles);
  const firstPage = pageFromPath(window.location.pathname);
  const newOnly = window.history.state?.newRolesOnly === true;
  const shown = savedRoleList(window.history.state, roleListKey(filters, firstPage, newOnly));
  return { filters, firstPage, newOnly, shown };
}

// After the first page load the list mounts on client navigations, where it can start from the URL.
let hydrated = false;

// Every role ships with the page, so search and filters run in the browser and the URL just records them.
// The list renders a page of companies at a time and adds the next as you near the end; each unfiltered
// page also has its own URL (/page/2, ...), so the "More roles" link is a real link for crawlers.
export default function Board({ roles, companies, page = 1 }: { roles: Role[]; companies: CompanyName[]; page?: number }) {
  const [initial] = useState(() => (hydrated ? readLocation(roles) : null));
  const [filters, setFilters] = useState<Filters>(initial?.filters ?? {});
  const shownFilters = useDeferredValue(filters);
  const { visit, unavailable } = useVisitHighlights(roles, initial !== null);
  const [newOnly, setNewOnly] = useState(initial?.newOnly ?? false);
  const [firstPage, setFirstPage] = useState(initial?.firstPage ?? page);
  const [more, setMore] = useState<RoleListState>(initial?.shown ?? { list: "", count: 1 });
  const listRef = useRef<HTMLDivElement>(null);
  // Phones and desktops use different filter controls; once the browser knows which it is, drop the other.
  const wide = useWide();
  const moreRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    hydrated = true;
    const read = () => {
      const v = readLocation(roles);
      setFilters(v.filters);
      setFirstPage(v.firstPage);
      setNewOnly(v.newOnly);
      setMore(v.shown);
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [roles]);

  const select = useCallback((next: Filters, onlyNew = newOnly) => {
    setFilters(next);
    setNewOnly(onlyNew);
    setFirstPage(1);
    window.history.pushState({ newRolesOnly: onlyNew }, "", filtersHref(next));
    window.scrollTo({ top: 0 });
  }, [newOnly]);

  const search = useCallback((q: string) => {
    const next = { ...filters, q: q.trim() ? q : undefined };
    setFilters(next);
    window.history.replaceState({ ...window.history.state, newRolesOnly: newOnly }, "", filtersHref({ ...next, q: next.q?.trim() }));
    setFirstPage(1);
  }, [filters, newOnly]);

  const query = shownFilters.q?.trim();
  const active = { ...shownFilters, q: query };
  const byDate = active.sort === "newest";
  // Only the default company list has its own /page/n URLs; any other view starts at its top.
  const linked = !newOnly && filtersHref(active) === "/";
  const available = newOnly ? roles.filter((r) => visit?.newKeys.has(r.key)) : roles;
  const shown = filterRoles(available, active);
  const groups = groupByCompany(shown);
  const datePages = byDate ? chunk(sortByPosted(shown)) : [];
  const companyPages = byDate ? [] : paginate(groups);
  const pageCount = byDate ? datePages.length : companyPages.length;
  const first = Math.max(1, Math.min(linked ? firstPage : 1, pageCount));
  const list = roleListKey(active, first, newOnly);
  const count = more.list === list ? more.count : 1;
  const expanded = more.list === list ? more.expanded : undefined;
  const last = Math.min(first + count - 1, pageCount);
  const visible = companyPages.slice(first - 1, last).flat();
  const visibleRoles = datePages.slice(first - 1, last).flat();
  const hasMore = last < pageCount;
  // On phones companies start collapsed, unless the filters already narrowed things down.
  const openAll = newOnly || groups.length <= 3 || Boolean(active.company);
  const open = new Set(expanded ?? (openAll ? groups.map((g) => g.slug) : []));

  useLayoutEffect(() => {
    const column = listRef.current?.closest("article");
    if (!column) return;
    if (window.matchMedia(WIDE).matches) {
      column.scrollTop = roleScrollTop(window.history.state, list);
    }
    const saver = debounceScrollSave(() => {
      window.history.replaceState({
        ...window.history.state,
        roleScroll: { list, top: column.scrollTop },
      }, "");
    });
    const navigate = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('a[href^="/jobs/"]')) saver.flush();
    };
    column.addEventListener("scroll", saver.schedule);
    column.addEventListener("click", navigate, true);
    window.addEventListener("pagehide", saver.flush);
    return () => {
      saver.cancel();
      column.removeEventListener("scroll", saver.schedule);
      column.removeEventListener("click", navigate, true);
      window.removeEventListener("pagehide", saver.flush);
    };
  }, [list]);

  const saveList = useCallback((next: RoleListState) => {
    setMore(next);
    window.history.replaceState({ ...window.history.state, roleList: next }, "");
  }, []);

  function toggle(slug: string) {
    const next = new Set(open);
    if (!next.delete(slug)) next.add(slug);
    saveList({ list, count, expanded: [...next] });
  }

  const showMore = useCallback(() => {
    saveList({ list, count: count + 1, expanded });
  }, [list, count, expanded, saveList]);

  useEffect(() => {
    const target = moreRef.current;
    if (!hasMore || !target) return;
    // On wide screens the role column scrolls on its own; on phones the window does.
    const column = listRef.current?.closest("article");
    const root = column && /auto|scroll/.test(getComputedStyle(column).overflowY) ? column : null;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && showMore(), {
      root,
      rootMargin: "0px 0px 600px 0px",
    });
    io.observe(target);
    return () => io.disconnect();
  }, [hasMore, showMore]);

  return (
    <>
      <SkipLink target="results">Skip to results</SkipLink>
      {wide !== true && (
        <MobileBar roles={available} companies={companies} filters={active} onSelect={select} query={filters.q ?? ""} onSearch={search} />
      )}
      {wide !== false && (
        <Sidebar
          roles={available}
          companies={companies}
          filters={active}
          onSelect={select}
          query={filters.q ?? ""}
          onSearch={search}
          hideOnMobile
        />
      )}
      <article id="results" role="main" tabIndex={-1} aria-labelledby="results-title">
        <header>
          <h2 id="results-title">{heading(active, companies)}</h2>
          <h3 aria-live="polite" aria-atomic="true">
            {shown.length} {newOnly ? "new" : "open"} {shown.length === 1 ? "role" : "roles"}
            {query ? ` matching \u201c${query}\u201d` : ""}
          </h3>
          <p className="sort">
            Sort by{" "}
            <FilterLink to={{ ...active, sort: undefined }} onSelect={select} current={!byDate}>
              company
            </FilterLink>
            {" \u00b7 "}
            <FilterLink to={{ ...active, sort: "newest" }} onSelect={select} current={byDate}>
              date posted
            </FilterLink>
          </p>
          <p className="sort">
            Posted:{" "}
            <FilterLink to={{ ...active, days: undefined }} onSelect={select} current={!active.days}>
              anytime
            </FilterLink>
            {([7, 30] as const).map((days) => (
              <span key={days}>
                {" · "}
                <FilterLink to={{ ...active, days }} onSelect={select} current={active.days === days}>
                  {days} days
                </FilterLink>
              </span>
            ))}
          </p>
          <VisitNotice visit={visit} unavailable={unavailable} newOnly={newOnly} onToggle={() => {
            const next = !newOnly;
            setNewOnly(next);
            setMore({ list: "", count: 1 });
            window.history.replaceState({ ...window.history.state, newRolesOnly: next, roleList: null }, "");
          }} />
        </header>
        <div className="article-body" ref={listRef}>
          {linked && first > 1 ? (
            <p className="more">
              <Link href={pageHref(first - 1)} prefetch={false}>
                Earlier roles
              </Link>
            </p>
          ) : null}
          {shown.length && byDate ? (
            <ul className="roles by-date">
              {visibleRoles.map((r) => (
                <RoleItem key={r.key} role={r} isNew={visit?.newKeys.has(r.key)} showCompany />
              ))}
            </ul>
          ) : shown.length ? (
            visible.map((g) => {
              const expanded = open.has(g.slug);
              const newCount = g.roles.filter((r) => visit?.newKeys.has(r.key)).length;
              return (
                <section key={g.slug} className={expanded ? "company" : "company collapsed"}>
                  <h4>
                    <FilterLink to={{ ...active, company: g.slug }} onSelect={select} className="desktop-only">
                      {g.name}
                      {newCount > 0 && <span className="new-mark">{newCount} new</span>}
                    </FilterLink>
                    <small className="desktop-only">{g.roles.length}</small>
                    <button type="button" className="toggle" aria-expanded={expanded} onClick={() => toggle(g.slug)}>
                      <span>
                        {g.name}
                        {newCount > 0 && <span className="new-mark">{newCount} new</span>}
                        <span className="meta">{summarizePlaces(countBy(g.roles, rolePlaces).map(([p]) => p))}</span>
                      </span>
                      <small>
                        {g.roles.length} {expanded ? "\u2212" : "+"}
                      </small>
                    </button>
                  </h4>
                  <ul className="roles">
                    {g.roles.map((r) => (
                      <RoleItem key={r.key} role={r} isNew={visit?.newKeys.has(r.key)} />
                    ))}
                  </ul>
                </section>
              );
            })
          ) : (
            <p className="empty">
              No roles match.{" "}
              <FilterLink to={{ sort: active.sort }} onSelect={(next) => select(next, false)}>
                Clear filters
              </FilterLink>
            </p>
          )}
          {hasMore ? (
            <p className="more" ref={moreRef}>
              {!linked ? (
                <button type="button" onClick={showMore}>
                  More roles
                </button>
              ) : (
                <Link
                  href={pageHref(last + 1)}
                  prefetch={false}
                  onClick={(e) => {
                    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();
                    showMore();
                  }}
                >
                  More roles
                </Link>
              )}
            </p>
          ) : null}
        </div>
        <Footer />
      </article>
    </>
  );
}
