const RETRY_BUDGET_MS = 10_000;
const COOLDOWN_BUDGET_MS = 60_000;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class TransientError extends Error {
  status?: number;
  retryAfter?: number;
}

function retryAfter(value: string | null): number | undefined {
  if (!value) return;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
}

async function request<T>(url: string): Promise<T> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
      headers: { "User-Agent": "forwarddeployed/1.0", Accept: "application/json" },
    });
    if (res.ok) return await res.json() as T;
    await res.body?.cancel();
    const message = `${res.status} ${url}`;
    if (res.status !== 408 && res.status !== 429 && res.status < 500) throw new Error(message);
    const error = new TransientError(message);
    error.status = res.status;
    error.retryAfter = retryAfter(res.headers.get("Retry-After"));
    throw error;
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError || error instanceof DOMException) {
      throw new TransientError(`Failed to read ${url}`, { cause: error });
    }
    throw error;
  }
}

// Board lists, classification lookups and detail pages share four slots per process.
// Pace each slot even when requests finish quickly (at most 10 starts/second on average).
const available = [0, 0, 0, 0];
const waiting: ((time: number) => void)[] = [];
let pausedUntil = 0;
let cooldownDeadline = 0;
let blockedUntil = 0;

function pauseGreenhouse(now: number, retry: number) {
  cooldownDeadline ||= now + COOLDOWN_BUDGET_MS;
  if (retry > cooldownDeadline) {
    // Leave long Retry-After values in force without making callers sleep through them.
    pausedUntil = 0;
    blockedUntil = Math.max(blockedUntil, retry);
  } else if (now >= blockedUntil) {
    pausedUntil = Math.max(pausedUntil, retry);
  }
}

async function greenhouse<T>(url: string): Promise<T> {
  let next = available.shift() ?? await new Promise<number>((resolve) => waiting.push(resolve));
  let deadline = 0;
  try {
    for (let attempt = 0; ; attempt++) {
      for (;;) {
        const now = Date.now();
        if (now < blockedUntil) throw new TransientError("Greenhouse cooldown exceeds wait budget");
        const wait = Math.max(next, pausedUntil) - now;
        if (wait <= 0) break;
        await sleep(wait);
      }
      const started = Date.now();
      if (blockedUntil || (cooldownDeadline && started >= pausedUntil + RETRY_BUDGET_MS)) {
        blockedUntil = 0;
        cooldownDeadline = 0;
      }
      next = started + 400;
      deadline ||= started + RETRY_BUDGET_MS;
      try {
        const result = await request<T>(url);
        if (started >= pausedUntil && !blockedUntil) cooldownDeadline = 0;
        return result;
      } catch (error) {
        if (!(error instanceof TransientError)) throw error;
        const now = Date.now();
        const retry = now + (error.retryAfter ?? 500 * 2 ** attempt);
        const shared = error.status === 429 || error.retryAfter !== undefined;
        if (shared) pauseGreenhouse(now, retry);
        if (attempt >= 2 || (shared ? now < blockedUntil : retry > deadline)) throw error;
        next = Math.max(next, retry);
      }
    }
  } finally {
    const resume = waiting.shift();
    if (resume) resume(next);
    else available.push(next);
  }
}

export function getJson<T>(url: string): Promise<T> {
  return url.startsWith("https://boards-api.greenhouse.io/") ? greenhouse<T>(url) : request<T>(url);
}
