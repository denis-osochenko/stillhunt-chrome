import { TrackerError } from "../../errors";

export const SHEETS_BASE = "https://sheets.googleapis.com/v4/";

export interface SheetsClientOptions {
  /** Non-interactive token; fails with a TrackerError (AuthExpired) when signed out. */
  token: (interactive: false) => Promise<string>;
  /** Forget a cached token that the API rejected. */
  dropToken: (t: string) => Promise<void>;
  fetch?: typeof fetch;
  /** Per-attempt deadline in ms (default 20000). */
  timeoutMs?: number;
  /** Backoff delay; injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Jitter source in [0, 1); injectable for tests. */
  random?: () => number;
}

const DEFAULT_TIMEOUT_MS = 20_000;
/** A GET is tried 1 + 2 times; writes are never repeated. */
const MAX_GET_ATTEMPTS = 3;
const MAX_RETRY_AFTER_S = 10;
const BASE_DELAY_MS = 500;
const JITTER_MS = 250;
const TIMEOUT_MESSAGE = "Google Sheets did not answer in time.";

function isTimeout(e: unknown): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { name?: unknown }).name === "TimeoutError"
  );
}

interface ApiError {
  message?: unknown;
  status?: unknown;
  errors?: { reason?: unknown }[];
}

async function apiError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: ApiError };
    return body.error ?? {};
  } catch {
    return {};
  }
}

function isQuota(err: ApiError): boolean {
  return (
    err.status === "RESOURCE_EXHAUSTED" ||
    (err.errors ?? []).some(
      (e) =>
        e.reason === "rateLimitExceeded" ||
        e.reason === "userRateLimitExceeded",
    )
  );
}

/** Seconds from a Retry-After header (digits only), else undefined. */
function retryAfterMs(res: Response): number | undefined {
  const raw = res.headers.get("Retry-After")?.trim();
  if (raw === undefined || !/^\d+$/.test(raw)) return undefined;
  return Math.min(Number(raw), MAX_RETRY_AFTER_S) * 1000;
}

type Query = Record<string, string | string[]>;

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** A 2xx body that is not JSON is Unknown; a body cut off by the network or an abort is Offline. */
async function parseBody<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof SyntaxError)
      throw new TrackerError(
        "Unknown",
        "Google Sheets sent an unreadable reply.",
      );
    if (
      e instanceof TypeError ||
      (e instanceof Error && e.name === "AbortError") ||
      isTimeout(e) ||
      isOffline()
    )
      throw new TrackerError(
        "Offline",
        "The reply from Google Sheets was cut off.",
      );
    throw new TrackerError(
      "Unknown",
      e instanceof Error ? e.message : String(e),
    );
  }
}

/**
 * Thin Sheets API v4 client. 401: drop the token, retry once with a fresh one,
 * then AuthExpired. Network failure, timeout, 5xx or `navigator.onLine === false`:
 * Offline. 403: Forbidden (RateLimited when the body says quota). 429: RateLimited.
 * 404: NotFound. Anything else: Unknown with the API's message.
 * Only GET is retried on Offline/RateLimited (2 retries, Retry-After or backoff).
 */
export class SheetsClient {
  private readonly token: SheetsClientOptions["token"];
  private readonly dropToken: SheetsClientOptions["dropToken"];
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;

  constructor(opts: SheetsClientOptions) {
    this.token = opts.token;
    this.dropToken = opts.dropToken;
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.sleep =
      opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.random = opts.random ?? Math.random;
  }

  /** fetch with a per-attempt deadline; a stalled call rejects with the signal's reason. */
  private fetchWithDeadline(url: string, init: RequestInit): Promise<Response> {
    const signal = AbortSignal.timeout(this.timeoutMs);
    return new Promise<Response>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      this.fetchFn(url, { ...init, signal })
        .then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", onAbort));
    });
  }

  get<T>(path: string, query?: Query): Promise<T> {
    return this.request<T>("GET", path, query, undefined);
  }

  post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("POST", path, undefined, body);
  }

  patch<T>(path: string, query: Query, body: unknown): Promise<T> {
    return this.request<T>("PATCH", path, query, body);
  }

  private async request<T>(
    method: "GET" | "POST" | "PATCH",
    path: string,
    query: Query | undefined,
    body: unknown,
  ): Promise<T> {
    const url = new URL(path, SHEETS_BASE);
    for (const [k, v] of Object.entries(query ?? {})) {
      for (const one of Array.isArray(v) ? v : [v])
        url.searchParams.append(k, one);
    }
    const maxAttempts = method === "GET" ? MAX_GET_ATTEMPTS : 1;
    let authRetried = false;
    for (let attempt = 0; ;) {
      const token = await this.token(false);
      if (isOffline())
        throw new TrackerError(
          "Offline",
          "No connection.",
          undefined,
          undefined,
          attempt === 0 && !authRetried, // nothing of this call was sent yet
        );
      let failure: TrackerError;
      let waitMs: number | undefined;
      try {
        const res = await this.fetchWithDeadline(url.toString(), {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body !== undefined
              ? { "Content-Type": "application/json" }
              : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        if (res.status === 401) {
          await this.dropToken(token);
          if (!authRetried) {
            authRetried = true;
            continue;
          }
          throw new TrackerError("AuthExpired", "Google sign-in expired.");
        }
        if (res.ok) return await parseBody<T>(res);
        const status = res.status;
        const err = await apiError(res);
        if (status === 404)
          throw new TrackerError(
            "NotFound",
            typeof err.message === "string" ? err.message : "Not found.",
            undefined,
            status,
          );
        if (status === 429 || (status === 403 && isQuota(err))) {
          failure = new TrackerError(
            "RateLimited",
            "Google is limiting requests right now.",
            undefined,
            status,
          );
          waitMs = retryAfterMs(res);
        } else if (status === 403) {
          throw new TrackerError(
            "Forbidden",
            "Google refused access to this spreadsheet.",
            undefined,
            status,
          );
        } else if (status >= 500) {
          failure = new TrackerError(
            "Offline",
            `Google Sheets is unavailable right now (HTTP ${status}).`,
            undefined,
            status,
          );
          waitMs = retryAfterMs(res);
        } else {
          throw new TrackerError(
            "Unknown",
            typeof err.message === "string"
              ? err.message
              : `Google Sheets request failed (HTTP ${status})`,
            undefined,
            status,
          );
        }
      } catch (e) {
        if (e instanceof TrackerError) {
          if (e.code !== "Offline" || e.status !== undefined) throw e;
          failure = e;
        } else if (isTimeout(e)) {
          failure = new TrackerError("Offline", TIMEOUT_MESSAGE);
        } else if (e instanceof TypeError || isOffline()) {
          failure = new TrackerError(
            "Offline",
            "Google Sheets is unreachable.",
          );
        } else {
          throw new TrackerError(
            "Unknown",
            e instanceof Error ? e.message : String(e),
          );
        }
      }
      attempt++;
      if (attempt >= maxAttempts) throw failure;
      await this.sleep(
        waitMs ??
          BASE_DELAY_MS * 2 ** (attempt - 1) + this.random() * JITTER_MS,
      );
    }
  }
}
