import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dropToken, getToken, signOut } from "./auth";
import { GOOGLE_SCOPE } from "../config";

const identity = {
  getAuthToken: vi.fn(),
  removeCachedAuthToken: vi.fn(),
  clearAllCachedAuthTokens: vi.fn(),
};

beforeEach(() => {
  for (const f of Object.values(identity))
    f.mockReset().mockResolvedValue(undefined);
  (browser as unknown as { identity: unknown }).identity = identity;
});
afterEach(() => vi.unstubAllGlobals());

describe("getToken", () => {
  it("requests the drive.file scope and accepts the object form", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}")),
    );
    identity.getAuthToken.mockResolvedValue({ token: "tok" });
    await expect(getToken(true)).resolves.toBe("tok");
    expect(identity.getAuthToken).toHaveBeenCalledWith({
      interactive: true,
      scopes: [GOOGLE_SCOPE],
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
    vi.fn(async (url: string) => {
      const t = new URL(url).searchParams.get("access_token") ?? "";
      return valid[t]
        ? new Response(JSON.stringify({ scope: "drive.file" }))
        : new Response(JSON.stringify({ error: "invalid_token" }), {
            status: 400,
          });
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
