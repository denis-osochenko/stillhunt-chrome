import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dropToken, getToken, signOut } from "./auth";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { GOOGLE_SCOPE, GOOGLE_SCOPES } from "@/config";
import { readKey, STORAGE_KEYS, writeKey } from "./storage";

const identity = {
  getAuthToken: vi.fn(),
  removeCachedAuthToken: vi.fn(),
  clearAllCachedAuthTokens: vi.fn(),
};

beforeEach(() => {
  fakeBrowser.reset();
  for (const f of Object.values(identity))
    f.mockReset().mockResolvedValue(undefined);
  (browser as unknown as { identity: unknown }).identity = identity;
});
afterEach(() => vi.unstubAllGlobals());

describe("getToken", () => {
  it("requests the sign-in scopes and accepts the object form", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}")),
    );
    identity.getAuthToken.mockResolvedValue({ token: "tok" });
    await expect(getToken(true)).resolves.toBe("tok");
    expect(identity.getAuthToken).toHaveBeenCalledWith({
      interactive: true,
      scopes: [...GOOGLE_SCOPES],
    });
  });
  it("accepts the string form", async () => {
    identity.getAuthToken.mockResolvedValue("tok2");
    await expect(getToken(false)).resolves.toBe("tok2");
  });
  it("non-interactive with no token is AuthExpired", async () => {
    identity.getAuthToken.mockResolvedValue({});
    await expect(getToken(false)).rejects.toMatchObject({
      code: "AuthExpired",
    });
  });
  it("an AuthExpired raised before any request is flagged unsent", async () => {
    identity.getAuthToken.mockResolvedValue({});
    await expect(getToken(false)).rejects.toMatchObject({ unsent: true });
    identity.getAuthToken.mockRejectedValue(new Error("boom"));
    await expect(getToken(false)).rejects.toMatchObject({ unsent: true });
  });
  it("a rejected call is AuthExpired", async () => {
    identity.getAuthToken.mockRejectedValue(
      new Error("The user did not approve access."),
    );
    await expect(getToken(false)).rejects.toMatchObject({
      code: "AuthExpired",
    });
  });
});

describe("getToken sign-in cancel", () => {
  it.each([
    "The user did not approve access.",
    "OAuth2 request failed: Service responded with error: 'access_denied' (canceled)",
  ])("interactive %s is SignInCancelled", async (message) => {
    identity.getAuthToken.mockRejectedValue(new Error(message));
    await expect(getToken(true)).rejects.toMatchObject({
      code: "SignInCancelled",
    });
  });
  it("an interactive real failure stays AuthExpired", async () => {
    identity.getAuthToken.mockRejectedValue(new Error("Network error"));
    await expect(getToken(true)).rejects.toMatchObject({
      code: "AuthExpired",
      message: "Network error",
    });
  });
});

describe("dropToken / signOut", () => {
  it("dropToken removes the cached token", async () => {
    await dropToken("t");
    expect(identity.removeCachedAuthToken).toHaveBeenCalledWith({ token: "t" });
  });
  it("signOut revokes, then drops the token, then clears the cache", async () => {
    const order: string[] = [];
    const fetchMock = vi.fn(async () => {
      order.push("revoke");
      return new Response("{}");
    });
    vi.stubGlobal("fetch", fetchMock);
    identity.removeCachedAuthToken.mockImplementation(async () => {
      order.push("drop");
    });
    identity.clearAllCachedAuthTokens.mockImplementation(async () => {
      order.push("clear");
    });
    identity.getAuthToken.mockResolvedValue({ token: "abc d" });
    await signOut();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://oauth2.googleapis.com/revoke",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "token=abc+d",
      },
    );
    expect(order).toEqual(["revoke", "drop", "clear"]);
  });
  it("sign-out posts the token to the revoke endpoint as a form body", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    identity.getAuthToken.mockResolvedValue({ token: "abc d" });
    await signOut();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://oauth2.googleapis.com/revoke",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "token=abc+d",
      },
    );
  });
  it("signOut with no cached token still clears the cache and does not call fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    identity.getAuthToken.mockResolvedValue({});
    await signOut();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(identity.clearAllCachedAuthTokens).toHaveBeenCalled();
  });
});

describe("getToken interactive validation", () => {
  const tokenInfo = (valid: Record<string, boolean>) =>
    vi.fn(async (_url: string, init?: { body?: unknown }) => {
      const t =
        new URLSearchParams(String(init?.body ?? "")).get("access_token") ?? "";
      return valid[t]
        ? new Response(JSON.stringify({ scope: "drive.file" }))
        : new Response(JSON.stringify({ error: "invalid_token" }), {
            status: 400,
          });
    });

  it("sends the token in a POST body, never in the URL", async () => {
    const fetchMock = tokenInfo({ "a b&c": true });
    vi.stubGlobal("fetch", fetchMock);
    identity.getAuthToken.mockResolvedValue({ token: "a b&c" });
    await getToken(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://oauth2.googleapis.com/tokeninfo");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "Content-Type": "application/x-www-form-urlencoded",
    });
    expect(init.body).toBe("access_token=a%20b%26c");
  });

  it("replaces a cached token Google rejects, drops it and signs in again", async () => {
    const fetchMock = tokenInfo({ fresh: true });
    vi.stubGlobal("fetch", fetchMock);
    identity.getAuthToken
      .mockResolvedValueOnce({ token: "stale" })
      .mockResolvedValueOnce({ token: "fresh" });
    await expect(getToken(true)).resolves.toBe("fresh");
    expect(identity.removeCachedAuthToken).toHaveBeenCalledWith({
      token: "stale",
    });
    expect(identity.clearAllCachedAuthTokens).toHaveBeenCalled();
    expect(identity.getAuthToken).toHaveBeenCalledTimes(2);
  });
  it("a token that stays invalid after one retry is AuthExpired", async () => {
    vi.stubGlobal("fetch", tokenInfo({}));
    identity.getAuthToken.mockResolvedValue({ token: "stale" });
    await expect(getToken(true)).rejects.toMatchObject({
      code: "AuthExpired",
    });
    expect(identity.getAuthToken).toHaveBeenCalledTimes(2);
  });
  it("a non-interactive call never validates", async () => {
    const fetchMock = tokenInfo({});
    vi.stubGlobal("fetch", fetchMock);
    identity.getAuthToken.mockResolvedValue({ token: "t" });
    await expect(getToken(false)).resolves.toBe("t");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([429, 403])(
    "a tokeninfo %i counts as usable, with no retry",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("{}", { status })),
      );
      identity.getAuthToken.mockResolvedValue({ token: "t" });
      await expect(getToken(true)).resolves.toBe("t");
      expect(identity.getAuthToken).toHaveBeenCalledTimes(1);
      expect(identity.clearAllCachedAuthTokens).not.toHaveBeenCalled();
    },
  );
  it("a 401 counts as invalid", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 401 })),
    );
    identity.getAuthToken.mockResolvedValue({ token: "t" });
    await expect(getToken(true)).rejects.toMatchObject({ code: "AuthExpired" });
  });
  it("a timed-out tokeninfo call counts as usable and carries a timeout signal", async () => {
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn(
      async (_url: string, init?: { signal?: AbortSignal }) => {
        signal = init?.signal;
        throw new DOMException("timed out", "TimeoutError");
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    identity.getAuthToken.mockResolvedValue({ token: "t" });
    await expect(getToken(true)).resolves.toBe("t");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(signal).toBeInstanceOf(AbortSignal);
  });
  it("cancelling the second prompt after a rejected token is SignInCancelled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 400 })),
    );
    identity.getAuthToken
      .mockResolvedValueOnce({ token: "stale" })
      .mockRejectedValueOnce(new Error("The user did not approve access."));
    await expect(getToken(true)).rejects.toMatchObject({
      code: "SignInCancelled",
    });
  });
});

describe("account binding", () => {
  const info = (body: unknown, status = 200) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));
  const stored = () => readKey("local", STORAGE_KEYS.account);

  it("a silent call after an interactive sign-in names the account that signed in", async () => {
    vi.stubGlobal("fetch", info({ sub: "123" }));
    identity.getAuthToken.mockResolvedValue({ token: "tok" });
    await getToken(true);
    expect(await stored()).toEqual({ id: "123" });
    await getToken(false);
    expect(identity.getAuthToken).toHaveBeenLastCalledWith({
      interactive: false,
      scopes: [...GOOGLE_SCOPES],
      account: { id: "123" },
    });
  });
  it("with no stored account a silent call uses drive.file alone and no account", async () => {
    identity.getAuthToken.mockResolvedValue({ token: "tok" });
    await getToken(false);
    expect(identity.getAuthToken).toHaveBeenLastCalledWith({
      interactive: false,
      scopes: [GOOGLE_SCOPE],
    });
  });
  it("an interactive call never names an account", async () => {
    await writeKey("local", STORAGE_KEYS.account, { id: "old" });
    vi.stubGlobal("fetch", info({ sub: "new" }));
    identity.getAuthToken.mockResolvedValue({ token: "tok" });
    await getToken(true);
    expect(identity.getAuthToken).toHaveBeenLastCalledWith({
      interactive: true,
      scopes: [...GOOGLE_SCOPES],
    });
  });
  it("a second sign-in with another account overwrites the first", async () => {
    identity.getAuthToken.mockResolvedValue({ token: "tok" });
    vi.stubGlobal("fetch", info({ sub: "1" }));
    await getToken(true);
    vi.stubGlobal("fetch", info({ sub: "2" }));
    await getToken(true);
    expect(await stored()).toEqual({ id: "2" });
  });
  it.each([
    ["no sub", () => info({ scope: "x" })],
    ["an empty sub", () => info({ sub: "" })],
    ["a 5xx", () => info({}, 503)],
    [
      "a network error",
      () => vi.fn(async () => Promise.reject(new Error("x"))),
    ],
    ["a non-JSON body", () => vi.fn(async () => new Response("nope"))],
  ])("tokeninfo with %s leaves the stored account unchanged", async (_n, f) => {
    await writeKey("local", STORAGE_KEYS.account, { id: "keep" });
    vi.stubGlobal("fetch", f());
    identity.getAuthToken.mockResolvedValue({ token: "tok" });
    await expect(getToken(true)).resolves.toBe("tok");
    expect(await stored()).toEqual({ id: "keep" });
  });
  it("the retry after a rejected token stores the new account", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { body?: unknown }) =>
        String(init?.body).includes("stale")
          ? new Response("{}", { status: 400 })
          : new Response(JSON.stringify({ sub: "9" })),
      ),
    );
    identity.getAuthToken
      .mockResolvedValueOnce({ token: "stale" })
      .mockResolvedValueOnce({ token: "fresh" });
    await getToken(true);
    expect(await stored()).toEqual({ id: "9" });
  });
  it("a rejected token stores nothing", async () => {
    vi.stubGlobal("fetch", info({ sub: "7" }, 400));
    identity.getAuthToken.mockResolvedValue({ token: "t" });
    await expect(getToken(true)).rejects.toMatchObject({ code: "AuthExpired" });
    expect(await stored()).toBeUndefined();
  });
  it.each([[null], ["x"], [{}], [{ id: "" }], [{ id: 5 }]])(
    "a malformed stored value %j reads as no account",
    async (value) => {
      await writeKey("local", STORAGE_KEYS.account, value);
      identity.getAuthToken.mockResolvedValue({ token: "tok" });
      await getToken(false);
      expect(identity.getAuthToken).toHaveBeenLastCalledWith({
        interactive: false,
        scopes: [GOOGLE_SCOPE],
      });
    },
  );
  it("signOut removes the account, online and offline", async () => {
    identity.getAuthToken.mockResolvedValue({ token: "tok" });
    await writeKey("local", STORAGE_KEYS.account, { id: "1" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}")),
    );
    await signOut();
    expect(await stored()).toBeUndefined();
    await writeKey("local", STORAGE_KEYS.account, { id: "1" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("off"))),
    );
    await signOut();
    expect(await stored()).toBeUndefined();
  });
});
