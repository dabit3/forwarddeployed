export interface RoleListState {
  list: string;
  count: number;
  expanded?: string[];
}

export function savedRoleList(state: unknown, list: string): RoleListState {
  const saved = (state as { roleList?: RoleListState } | null)?.roleList;
  if (saved?.list !== list || !Number.isInteger(saved.count) || saved.count < 1) return { list, count: 1 };
  const { expanded } = saved;
  return Array.isArray(expanded) && expanded.every((slug) => typeof slug === "string")
    ? { list, count: saved.count, expanded }
    : { list, count: saved.count };
}

export function roleScrollTop(state: unknown, list: string): number {
  const saved = (state as { roleScroll?: { list?: unknown; top?: unknown } } | null)?.roleScroll;
  return saved?.list === list && typeof saved.top === "number" && Number.isFinite(saved.top) && saved.top >= 0
    ? saved.top
    : 0;
}

export function debounceScrollSave(save: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const flush = () => {
    cancel();
    save();
  };
  return {
    schedule() {
      cancel();
      timer = setTimeout(flush, 150);
    },
    flush,
    cancel,
  };
}
