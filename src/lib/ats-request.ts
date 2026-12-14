const MAX_WAIT_MS = 10_000;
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

async function greenhouse<T>(url: string): Promise<T> {
  let next = available.shift() ?? await new Promise<number>((resolve) => waiting.push(resolve));
  const deadline = Date.now() + MAX_WAIT_MS;
  try {
    for (let attempt = 0; ; attempt++) {
      while (Math.max(next, pausedUntil) > Date.now()) {
        const start = Math.max(next, pausedUntil);
        if (start > deadline) throw new TransientError("Greenhouse cooldown exceeds retry budget");
        await sleep(start - Date.now());
      }
      next = Date.now() + 400;
      try {
        return await request<T>(url);
      } catch (error) {
        if (!(error instanceof TransientError)) throw error;
        const retry = Date.now() + (error.retryAfter ?? 500 * 2 ** attempt);
        if (error.retryAfter !== undefined || error.status === 429) {
          pausedUntil = Math.max(pausedUntil, retry);
        }
        if (attempt >= 2 || retry > deadline) {
          // Don't spend the entire build retrying hundreds of boards during a sustained outage.
          if (error.status === 429) pausedUntil = Math.max(pausedUntil, Date.now() + 30_000);
          throw error;
        }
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
