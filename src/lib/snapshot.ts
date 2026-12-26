import type { Job } from "./ats.ts";

export const HOUR = 3_600_000;
export const HISTORY_HOURS = 6;

export interface Board {
  jobs: Job[];
  /** Absent on success, true on transient errors and false on terminal errors (e.g. 404). */
  unavailable?: boolean;
  missingContext?: string[];
  permanentContextError?: true;
}

export interface Snapshot {
  createdAt: number;
  boards: Record<string, Board>;
}

// A failed snapshot can't rule out a new posting. Recheck just this employer
// so a direct link can recover before the next hourly refresh.
export async function boardForPosting(
  id: string,
  board: Board,
  latest: Board,
  refresh: () => Promise<Board>,
): Promise<Job[]> {
  const uncertain = (b: Board) => b.unavailable || b.missingContext?.includes(id);
  if (!uncertain(latest) || board.jobs.some((job) => job.id === id)) return board.jobs;
  const fresh = await refresh();
  if (uncertain(fresh)) throw new Error(`Posting temporarily unavailable: ${id}`);
  return fresh.jobs;
}

// Only consult older snapshots for unresolved failures. In particular a successful
// empty board or a 404 must stop the search, even during a later outage.
export async function recoverBoards(
  current: Snapshot,
  previous: (hoursAgo: number) => Promise<Snapshot | null>,
  now = Date.now(),
): Promise<Record<string, Board>> {
  const boards = { ...current.boards };
  const pending = new Set(Object.keys(boards).filter((slug) => boards[slug].unavailable || boards[slug].missingContext?.length));
  for (let i = 1; pending.size && i <= HISTORY_HOURS; i++) {
    const snapshot = await previous(i);
    if (!snapshot || now - snapshot.createdAt >= HISTORY_HOURS * HOUR) continue;
    for (const slug of pending) {
      const old = snapshot.boards[slug];
      if (!old || old.unavailable) continue;
      const board = boards[slug];
      if (board.unavailable) {
        boards[slug] = old;
      } else {
        const ids = board.missingContext!;
        boards[slug] = {
          jobs: [...board.jobs, ...old.jobs.filter((job) => ids.includes(job.id))],
          missingContext: old.missingContext?.filter((id) => ids.includes(id)),
        };
      }
      if (!boards[slug].missingContext?.length) pending.delete(slug);
    }
  }
  return boards;
}

export class IncompleteSnapshotError extends Error {
  readonly snapshot: Snapshot;

  constructor(snapshot: Snapshot, unavailable: number, total: number) {
    super(`Incomplete job snapshot: ${unavailable} of ${total} boards are unavailable`);
    this.snapshot = snapshot;
  }
}

export function assertSnapshotCoverage(snapshot: Snapshot): void {
  const all = Object.values(snapshot.boards);
  const unavailable = all.filter((board) => board.unavailable).length;
  if (unavailable >= 5 && (unavailable >= 25 || unavailable / all.length >= 0.05)) {
    throw new IncompleteSnapshotError(snapshot, unavailable, all.length);
  }
}
