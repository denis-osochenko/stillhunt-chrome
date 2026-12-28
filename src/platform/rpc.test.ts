import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { must } from "@@/test/helpers/must";
import { TrackerError } from "@/errors";
import {
  CONTENT_SENDER,
  PAGE_SENDER,
  sendAs,
  sendMessagesAs,
} from "@@/test/helpers/rpc";
import { createRpc, type Caller } from "./rpc";

interface TestMap {
  "math.add": { params: { a: number; b: number }; result: number };
  "math.fail": { params: undefined; result: undefined };
  "math.nothing": { params: undefined; result: undefined };
}

const rpc = createRpc<TestMap>();
const { callRpc } = rpc;

const ALL: readonly Caller[] = ["page", "content"];
const options = {
  callers: {
    "math.add": ALL,
    "math.fail": ALL,
    "math.nothing": ["page"],
  } as Record<keyof TestMap, readonly Caller[]>,
  validate: {
    "math.add": (p: unknown) => p as TestMap["math.add"]["params"],
    "math.fail": () => undefined,
    "math.nothing": () => undefined,
  },
};
const registerRpc = (h: Parameters<typeof rpc.registerRpc>[0]) =>
  rpc.registerRpc(h, options);

describe("rpc", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    sendMessagesAs(PAGE_SENDER);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const handlers = {
    "math.add": async ({ a, b }: { a: number; b: number }) => a + b,
    "math.fail": async () => {
      throw new TrackerError("Conflict", "changed", { Status: "Saved" });
    },
    "math.nothing": async () => undefined,
  };

  it("round-trips a call through runtime messaging", async () => {
    registerRpc(handlers);
    expect(await callRpc("math.add", { a: 2, b: 3 })).toBe(5);
    expect(await callRpc("math.nothing", undefined)).toBeUndefined();
  });

  it("uses the { rpc, params } envelope and answers { ok, value }", async () => {
    registerRpc(handlers);
    expect(
      await sendAs(PAGE_SENDER, {
        rpc: "math.add",
        params: { a: 1, b: 1 },
      }),
    ).toEqual({ ok: true, value: 2 });
  });

  it("a file problem arrives with its reason", async () => {
    const file = { reason: "locked" } as const;
    registerRpc({
      ...handlers,
      "math.fail": () =>
        Promise.reject(
          new TrackerError(
            "FileProblem",
            "in use",
            undefined,
            undefined,
            false,
            file,
          ),
        ),
    });
    await expect(callRpc("math.fail", undefined)).rejects.toMatchObject({
      code: "FileProblem",
      message: "in use",
      file,
    });
  });

  it("rethrows a handler TrackerError on the caller side with code and current", async () => {
    registerRpc(handlers);
    const err = await callRpc("math.fail", undefined).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TrackerError);
    expect(err).toMatchObject({
      code: "Conflict",
      message: "changed",
      current: { Status: "Saved" },
    });
    expect(await sendAs(PAGE_SENDER, { rpc: "math.fail" })).toEqual({
      ok: false,
      error: {
        code: "Conflict",
        message: "changed",
        current: { Status: "Saved" },
      },
    });
  });

  it("answers an unknown method with an Unknown error", async () => {
    registerRpc(handlers);
    expect(await sendAs(PAGE_SENDER, { rpc: "math.nope" })).toMatchObject({
      ok: false,
      error: { code: "Unknown" },
    });
  });

  it("ignores messages without an rpc field so other listeners can answer", async () => {
    registerRpc(handlers);
    const other = vi.fn(
      (message: unknown, _s: unknown, sendResponse: (r: unknown) => void) => {
        if ((message as { type?: string }).type !== "other") return false;
        sendResponse("other-answer");
        return true;
      },
    );
    fakeBrowser.runtime.onMessage.addListener(other);
    expect(await sendAs(PAGE_SENDER, { type: "other" })).toBe("other-answer");
    expect(other).toHaveBeenCalledTimes(1);
  });

  it("the listener returns false for non-RPC messages and true for RPC ones", () => {
    const add = vi.spyOn(fakeBrowser.runtime.onMessage, "addListener");
    registerRpc(handlers);
    const listener = must(add.mock.calls[0])[0] as (
      m: unknown,
      s: unknown,
      r: (x: unknown) => void,
    ) => unknown;
    expect(listener({ type: "other:ping" }, {}, () => {})).toBe(false);
    expect(listener(undefined, {}, () => {})).toBe(false);
    expect(listener("text", {}, () => {})).toBe(false);
    expect(
      listener({ rpc: "math.add", params: { a: 1, b: 2 } }, {}, () => {}),
    ).toBe(true);
  });

  it("rejects a sender with another extension id", async () => {
    const run = vi.fn(async () => 1);
    registerRpc({ ...handlers, "math.nothing": run as never });
    const res = await sendAs(
      { id: "other-extension", url: PAGE_SENDER.url },
      { rpc: "math.nothing" },
    );
    expect(res).toMatchObject({
      ok: false,
      error: { code: "BadRequest", message: "Not allowed" },
    });
    const noId = await sendAs({}, { rpc: "math.nothing" });
    expect(noId).toMatchObject({ ok: false, error: { code: "BadRequest" } });
    expect(run).not.toHaveBeenCalled();
  });

  it("a content caller is refused a page-only method", async () => {
    const run = vi.fn(async () => undefined);
    registerRpc({ ...handlers, "math.nothing": run });
    expect(await sendAs(CONTENT_SENDER, { rpc: "math.nothing" })).toEqual({
      ok: false,
      error: { code: "BadRequest", message: "Not allowed" },
    });
    expect(run).not.toHaveBeenCalled();
    // A sender without a url is treated as content, never as a page.
    expect(
      await sendAs({ id: "test-extension-id" }, { rpc: "math.nothing" }),
    ).toMatchObject({ ok: false, error: { code: "BadRequest" } });
    expect(await sendAs(PAGE_SENDER, { rpc: "math.nothing" })).toEqual({
      ok: true,
      value: undefined,
    });
  });

  it("passes the caller to the handler", async () => {
    const seen: Caller[] = [];
    registerRpc({
      ...handlers,
      "math.add": async (_p, ctx) => {
        seen.push(ctx.caller);
        return 0;
      },
    });
    await sendAs(PAGE_SENDER, { rpc: "math.add", params: {} });
    await sendAs(CONTENT_SENDER, { rpc: "math.add", params: {} });
    expect(seen).toEqual(["page", "content"]);
  });

  it("a failing validator answers BadRequest and never calls the handler", async () => {
    const add = vi.fn(async () => 1);
    rpc.registerRpc(
      { ...handlers, "math.add": add },
      {
        ...options,
        validate: {
          ...options.validate,
          "math.add": () => {
            throw new TrackerError("BadRequest", "Invalid a");
          },
        },
      },
    );
    expect(
      await sendAs(PAGE_SENDER, { rpc: "math.add", params: { a: "x" } }),
    ).toEqual({
      ok: false,
      error: { code: "BadRequest", message: "Invalid a" },
    });
    expect(add).not.toHaveBeenCalled();
  });

  it("a method without a validator fails closed with BadRequest", async () => {
    const add = vi.fn(async () => 1);
    const validate: Partial<typeof options.validate> = { ...options.validate };
    delete validate["math.add"];
    rpc.registerRpc(
      { ...handlers, "math.add": add },
      { ...options, validate: validate as typeof options.validate },
    );
    expect(
      await sendAs(PAGE_SENDER, { rpc: "math.add", params: { a: 1, b: 2 } }),
    ).toMatchObject({ ok: false, error: { code: "BadRequest" } });
    expect(add).not.toHaveBeenCalled();
  });

  it("collapses a non-TrackerError message for a content caller but not for a page", async () => {
    const boom = async () => {
      throw new Error("GET https://sheets.googleapis.com/v4/x?key=abc failed");
    };
    registerRpc({ ...handlers, "math.add": boom });
    expect(
      await sendAs(CONTENT_SENDER, { rpc: "math.add", params: {} }),
    ).toEqual({
      ok: false,
      error: { code: "Unknown", message: "Request failed" },
    });
    expect(
      await sendAs(PAGE_SENDER, { rpc: "math.add", params: {} }),
    ).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("googleapis") as unknown },
    });
  });

  it("collapses the message of a TrackerError Unknown for a content caller but not for a page", async () => {
    const boom = async () => {
      throw new TrackerError(
        "Unknown",
        "Google said: key=abc at https://sheets.googleapis.com/v4/x",
      );
    };
    registerRpc({ ...handlers, "math.add": boom });
    expect(
      await sendAs(CONTENT_SENDER, { rpc: "math.add", params: {} }),
    ).toEqual({
      ok: false,
      error: { code: "Unknown", message: "Request failed" },
    });
    expect(
      await sendAs(PAGE_SENDER, { rpc: "math.add", params: {} }),
    ).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("googleapis") as unknown },
    });
  });

  it("keeps TrackerError code and message for a content caller", async () => {
    registerRpc({
      ...handlers,
      "math.add": async () => {
        throw new TrackerError("Offline", "You are offline");
      },
    });
    expect(
      await sendAs(CONTENT_SENDER, { rpc: "math.add", params: {} }),
    ).toEqual({
      ok: false,
      error: { code: "Offline", message: "You are offline" },
    });
  });

  it("hands the handler the validator's output, not the raw params", async () => {
    const add = vi.fn(async () => 1);
    rpc.registerRpc(
      { ...handlers, "math.add": add },
      {
        ...options,
        validate: { ...options.validate, "math.add": () => ({ a: 7, b: 8 }) },
      },
    );
    await sendAs(PAGE_SENDER, { rpc: "math.add", params: { evil: true } });
    expect(add).toHaveBeenCalledWith({ a: 7, b: 8 }, { caller: "page" });
  });

  it("throws when nothing answers", async () => {
    fakeBrowser.runtime.onMessage.addListener(() => false);
    await expect(callRpc("math.add", { a: 1, b: 1 })).rejects.toMatchObject({
      code: "Unknown",
    });
  });
});
