import type { Job } from "./ats.ts";

export const HOUR = 3_600_000;
export const HISTORY_HOURS = 6;

export interface Board {
  jobs: Job[];
  unavailable?: boolean;
  missingContext?: string[];
}

export interface Snapshot {
  createdAt: number;
  boards: Record<string, Board>;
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
