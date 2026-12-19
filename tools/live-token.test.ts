import { describe, expect, it, vi } from "vitest";
import { exchangeRefreshToken } from "./live-token";

const env = {
  LIVE_GOOGLE_CLIENT_ID: "cid-1",
  LIVE_GOOGLE_CLIENT_SECRET: "csecret-2",
  LIVE_GOOGLE_REFRESH_TOKEN: "rtoken-3",
};

const reply = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("exchangeRefreshToken", () => {
  it("posts the three secrets in the body, none in the URL, and returns the access token", async () => {
    const fetchFn = reply(200, { access_token: "ya29.abc" });
    await expect(
      exchangeRefreshToken(env, fetchFn as unknown as typeof fetch),
    ).resolves.toBe("ya29.abc");
    const [url, init] = fetchFn.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://oauth2.googleapis.com/token");
    for (const v of Object.values(env)) expect(url).not.toContain(v);
    expect(init.method).toBe("POST");
    const body = new URLSearchParams(init.body as string);
    expect(Object.fromEntries(body)).toEqual({
      grant_type: "refresh_token",
      client_id: "cid-1",
      client_secret: "csecret-2",
      refresh_token: "rtoken-3",
    });
  });

  it("throws on a non-200 without echoing the response body", async () => {
    const fetchFn = reply(400, { error: "invalid_grant", leak: "SECRET-BODY" });
    const err = await exchangeRefreshToken(
      env,
      fetchFn as unknown as typeof fetch,
    ).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("400");
    expect((err as Error).message).not.toContain("SECRET-BODY");
    expect((err as Error).message).not.toContain("invalid_grant");
  });

  it("throws when a 200 reply has no access_token", async () => {
    const fetchFn = reply(200, { token_type: "Bearer" });
    await expect(
      exchangeRefreshToken(env, fetchFn as unknown as typeof fetch),
    ).rejects.toThrow(/access_token/);
  });

  it("names the missing variables without calling fetch", async () => {
    const fetchFn = vi.fn();
    await expect(
      exchangeRefreshToken(
        { ...env, LIVE_GOOGLE_CLIENT_SECRET: " " },
        fetchFn as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/LIVE_GOOGLE_CLIENT_SECRET/);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
