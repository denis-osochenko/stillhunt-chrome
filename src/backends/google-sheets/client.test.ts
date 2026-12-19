import { afterEach, describe, expect, it, vi } from "vitest";
import { must } from "../../../test/helpers/must";
import { TrackerError } from "../../errors";
import { SheetsClient } from "./client";

interface StubRow {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** A client wired to stubbed fetch/sleep/random; rows are consumed in order. */
function setup(rows: StubRow[], tokens: string[] = ["t"]) {
  let tokenIdx = 0;
  const fetch = vi.fn<typeof globalThis.fetch>(async (): Promise<Response> => {
    const row = rows.shift();
    if (!row) throw new Error("unexpected extra fetch");
    return new Response(JSON.stringify(row.body ?? {}), {
      status: row.status,
      ...(row.headers ? { headers: row.headers } : {}),
    });
  });
  const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {});
  const dropToken = vi.fn<(t: string) => Promise<void>>(async () => {});
  const client = new SheetsClient({
    token: async () => tokens[Math.min(tokenIdx++, tokens.length - 1)] ?? "t",
    dropToken,
    fetch,
    timeoutMs: 1000,
    sleep,
    random: () => 0,
  });
  return { client, fetch, sleep, dropToken };
}

/** A client over a raw fetch stub (for non-Response results); no real back-off. */
function clientOver(fetch: typeof globalThis.fetch) {
  return new SheetsClient({
    token: async () => "t",
    dropToken: async () => {},
    fetch,
    timeoutMs: 1000,
    sleep: async () => {},
    random: () => 0,
  });
}

async function rejection(p: Promise<unknown>): Promise<TrackerError> {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(TrackerError);
  return e as TrackerError;
}

describe("SheetsClient", () => {
  it("GET 200 resolves with the parsed body and makes one fetch", async () => {
    const { client, fetch } = setup([{ status: 200, body: { ok: true } }]);
    await expect(client.get("values/Sheet!A1")).resolves.toEqual({
      ok: true,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("GET 401 then 200 drops the token once and retries", async () => {
    const { client, fetch, dropToken } = setup([
      { status: 401 },
      { status: 200, body: { ok: true } },
    ]);
    await expect(client.get("values/Sheet!A1")).resolves.toEqual({
      ok: true,
    });
    expect(dropToken).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("GET 401 twice rejects with AuthExpired", async () => {
    const { client } = setup([{ status: 401 }, { status: 401 }]);
    await expect(client.get("values/Sheet!A1")).rejects.toMatchObject({
      code: "AuthExpired",
    });
  });

  it("GET 403 rejects with Forbidden, status 403 and no retry", async () => {
    const { client, fetch, sleep } = setup([{ status: 403 }]);
    await expect(client.get("values/Sheet!A1")).rejects.toMatchObject({
      code: "Forbidden",
      status: 403,
      message: "Google refused access to this spreadsheet.",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("GET 403 RESOURCE_EXHAUSTED rejects with RateLimited after 3 fetches", async () => {
    const exhausted = {
      status: 403,
      body: { error: { status: "RESOURCE_EXHAUSTED" } },
    };
    const { client, fetch } = setup([exhausted, exhausted, exhausted]);
    await expect(client.get("values/Sheet!A1")).rejects.toMatchObject({
      code: "RateLimited",
      message: "Google is limiting requests right now.",
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("GET 404 rejects with NotFound and no retry", async () => {
    const { client, fetch } = setup([{ status: 404 }]);
    await expect(client.get("values/Sheet!A1")).rejects.toMatchObject({
      code: "NotFound",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("GET 429 with Retry-After: 2 sleeps 2000 ms and retries", async () => {
    const { client, fetch, sleep } = setup([
      { status: 429, headers: { "Retry-After": "2" } },
      { status: 200, body: { ok: true } },
    ]);
    await expect(client.get("values/Sheet!A1")).resolves.toEqual({
      ok: true,
    });
    expect(sleep).toHaveBeenCalledWith(2000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("GET 429 three times rejects with RateLimited after 3 fetches", async () => {
    const { client, fetch } = setup([
      { status: 429 },
      { status: 429 },
      { status: 429 },
    ]);
    await expect(client.get("values/Sheet!A1")).rejects.toMatchObject({
      code: "RateLimited",
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("GET 503, 503, 200 backs off 500 then 1000 ms and resolves", async () => {
    const { client, fetch, sleep } = setup([
      { status: 503 },
      { status: 503 },
      { status: 200, body: { ok: true } },
    ]);
    await expect(client.get("values/Sheet!A1")).resolves.toEqual({
      ok: true,
    });
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([500, 1000]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("GET 500 three times rejects with Offline", async () => {
    const { client } = setup([
      { status: 500 },
      { status: 500 },
      { status: 500 },
    ]);
    await expect(client.get("values/Sheet!A1")).rejects.toMatchObject({
      code: "Offline",
    });
  });

  it("GET whose fetch throws TypeError three times rejects with Offline", async () => {
    const fetch = vi.fn(async (): Promise<Response> => {
      throw new TypeError("network down");
    });
    const client = new SheetsClient({
      token: async () => "t",
      dropToken: vi.fn<(t: string) => Promise<void>>(async () => {}),
      fetch,
      timeoutMs: 1000,
      sleep: vi.fn<(ms: number) => Promise<void>>(async () => {}),
      random: () => 0,
    });
    await expect(client.get("values/Sheet!A1")).rejects.toMatchObject({
      code: "Offline",
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("GET never answering within timeoutMs rejects with Offline", async () => {
    // Real timers: the stub only settles when the client aborts the signal.
    const fetch = vi.fn(
      (
        _input: Parameters<typeof globalThis.fetch>[0],
        init?: Parameters<typeof globalThis.fetch>[1],
      ): Promise<Response> =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) return;
          signal.addEventListener("abort", () => {
            const reason: unknown = signal.reason;
            reject(reason);
          });
        }),
    );
    const client = new SheetsClient({
      token: async () => "t",
      dropToken: vi.fn<(t: string) => Promise<void>>(async () => {}),
      fetch,
      timeoutMs: 10,
      sleep: vi.fn<(ms: number) => Promise<void>>(async () => {}),
      random: () => 0,
    });
    await expect(client.get("values/Sheet!A1")).rejects.toMatchObject({
      code: "Offline",
      message: "Google Sheets did not answer in time.",
    });
  }, 2000);

  it("POST 503 rejects with Offline after exactly one fetch", async () => {
    const { client, fetch } = setup([{ status: 503 }]);
    await expect(
      client.post("values/Sheet!A1:append", { a: 1 }),
    ).rejects.toMatchObject({ code: "Offline" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("POST 429 rejects with RateLimited after exactly one fetch", async () => {
    const { client, fetch } = setup([{ status: 429 }]);
    await expect(
      client.post("values/Sheet!A1:append", { a: 1 }),
    ).rejects.toMatchObject({ code: "RateLimited" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("GET 400 with an error message rejects with Unknown and that message", async () => {
    const { client } = setup([
      { status: 400, body: { error: { message: "Bad range" } } },
    ]);
    await expect(client.get("values/Sheet!A1")).rejects.toMatchObject({
      code: "Unknown",
      message: "Bad range",
    });
  });
  it("sends the token, repeats array query keys and parses JSON", async () => {
    const { client, fetch } = setup(
      [{ status: 200, body: { ok: 1 } }],
      ["tok"],
    );
    const res = await client.get<{ ok: number }>(
      "spreadsheets/x/values:batchGet",
      {
        ranges: ["'A'", "'B b'"],
        valueRenderOption: "UNFORMATTED_VALUE",
      },
    );
    expect(res).toEqual({ ok: 1 });
    const [url, init] = must(fetch.mock.calls[0]);
    const u = new URL(String(url));
    expect(u.origin + u.pathname).toBe(
      "https://sheets.googleapis.com/v4/spreadsheets/x/values:batchGet",
    );
    expect(u.searchParams.getAll("ranges")).toEqual(["'A'", "'B b'"]);
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer tok");
  });

  it("posts a JSON body", async () => {
    const { client, fetch } = setup([{ status: 200 }]);
    await client.post("spreadsheets", { a: 1 });
    const init = must(fetch.mock.calls[0]?.[1]);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ a: 1 });
    expect(new Headers(init.headers).get("Content-Type")).toBe(
      "application/json",
    );
  });

  it("patch: 401 then 200 drops the token and retries", async () => {
    const { client, fetch, dropToken } = setup(
      [{ status: 401 }, { status: 200 }],
      ["old", "new"],
    );
    await client.patch("https://www.googleapis.com/drive/v3/files/x", {}, {});
    expect(dropToken).toHaveBeenCalledTimes(1);
    expect(dropToken).toHaveBeenCalledWith("old");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      new Headers(fetch.mock.calls[1]?.[1]?.headers).get("Authorization"),
    ).toBe("Bearer new");
  });

  it("a failing token provider passes its TrackerError through", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = new SheetsClient({
      token: async () => {
        throw new TrackerError("AuthExpired", "Not signed in to Google");
      },
      dropToken: async () => {},
      fetch,
      sleep: async () => {},
      random: () => 0,
    });
    const err = await rejection(client.get("spreadsheets/x"));
    expect(err.code).toBe("AuthExpired");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("fetch rejecting with a non-TypeError: Unknown with its message", async () => {
    const client = clientOver((async () => {
      throw new Error("boom");
    }) as typeof fetch);
    const err = await rejection(client.get("spreadsheets/x"));
    expect(err.code).toBe("Unknown");
    expect(err.message).toContain("boom");
  });

  describe("2xx body errors", () => {
    const fakeRes = (err: unknown) =>
      ({
        ok: true,
        status: 200,
        json: () => Promise.reject(err),
      }) as unknown as Response;

    it.each([
      [
        "a non-JSON body",
        "Unknown",
        () => new Response("not json", { status: 200 }),
      ],
      [
        "a body that fails mid-read",
        "Offline",
        () => fakeRes(new TypeError("network")),
      ],
      [
        "an aborted body",
        "Offline",
        () => fakeRes(new DOMException("aborted", "AbortError")),
      ],
    ] as const)("%s maps to %s", async (_name, code, make) => {
      const client = clientOver((async () => make()) as typeof fetch);
      const err = await rejection(client.get("spreadsheets/x"));
      expect(err.code).toBe(code);
    });
  });
});

describe("SheetsClient default back-off", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("without an injected sleep a retried GET waits 500 ms on a timer", async () => {
    vi.useFakeTimers();
    const rows = [{ status: 503 }, { status: 200, body: { ok: true } }];
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(JSON.stringify(rows[0]?.body ?? {}), {
          status: must(rows.shift()).status,
        }),
    );
    const client = new SheetsClient({
      token: async () => "t",
      dropToken: async () => {},
      fetch,
      timeoutMs: 60_000,
      random: () => 0,
    });
    const result = client.get("values/Sheet!A1");
    await vi.advanceTimersByTimeAsync(499);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    await expect(result).resolves.toEqual({ ok: true });
  });
});

describe("SheetsClient write safety", () => {
  function setupThrowingFetch() {
    const fetch = vi.fn(async (): Promise<Response> => {
      throw new TypeError("Failed to fetch");
    });
    const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {});
    const client = new SheetsClient({
      token: async () => "t",
      dropToken: vi.fn<(t: string) => Promise<void>>(async () => {}),
      fetch,
      timeoutMs: 1000,
      sleep,
      random: () => 0,
    });
    return { client, fetch, sleep };
  }

  it("POST is not retried when fetch throws a TypeError", async () => {
    const { client, fetch, sleep } = setupThrowingFetch();
    await expect(
      client.post("values/Sheet!A1:append", { a: 1 }),
    ).rejects.toMatchObject({ code: "Offline" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("Offline before any fetch is flagged unsent; a failed fetch is not", async () => {
    const { client, fetch } = setup([{ status: 200, body: {} }]);
    vi.stubGlobal("navigator", { onLine: false });
    try {
      await expect(client.get("values/Sheet!A1")).rejects.toMatchObject({
        code: "Offline",
        unsent: true,
      });
      await expect(
        client.post("values/Sheet!A1:append", {}),
      ).rejects.toMatchObject({ code: "Offline" });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetch).not.toHaveBeenCalled();
    const thrown = setupThrowingFetch();
    const err = await thrown.client
      .post("values/Sheet!A1:append", {})
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "Offline" });
    expect((err as { unsent?: boolean }).unsent).toBeUndefined();
  });

  it("PATCH is not retried when fetch throws a TypeError", async () => {
    const { client, fetch, sleep } = setupThrowingFetch();
    await expect(
      client.patch("values/Sheet!A1", { valueInputOption: "RAW" }, { a: 1 }),
    ).rejects.toMatchObject({ code: "Offline" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("PATCH 503 is not retried", async () => {
    const { client, fetch } = setup([{ status: 503 }]);
    await expect(
      client.patch("values/Sheet!A1", { valueInputOption: "RAW" }, { a: 1 }),
    ).rejects.toMatchObject({ code: "Offline" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("PATCH 429 is not retried", async () => {
    const { client, fetch } = setup([{ status: 429 }]);
    await expect(
      client.patch("values/Sheet!A1", { valueInputOption: "RAW" }, { a: 1 }),
    ).rejects.toMatchObject({ code: "RateLimited" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("Retry-After is capped at 10 seconds", async () => {
    const { client, sleep } = setup([
      { status: 429, headers: { "Retry-After": "99" } },
      { status: 200, body: { ok: true } },
    ]);
    await expect(client.get("values/Sheet!A1")).resolves.toEqual({
      ok: true,
    });
    expect(sleep).toHaveBeenCalledWith(10000);
  });

  it("a 401 retry does not consume a GET attempt", async () => {
    const { client, fetch, dropToken } = setup([
      { status: 503 },
      { status: 401 },
      { status: 503 },
      { status: 200, body: { ok: true } },
    ]);
    await expect(client.get("values/Sheet!A1")).resolves.toEqual({
      ok: true,
    });
    expect(dropToken).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
