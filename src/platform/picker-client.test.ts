// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pickSpreadsheet, pickFolder, READY_TIMEOUT_MS } from "./picker-client";
import { TrackerError } from "../errors";

const URL_ = "http://localhost:5174/";
const ORIGIN = "http://localhost:5174";

function fakePopup() {
  return { postMessage: vi.fn(), closed: false, close: vi.fn() };
}
function emit(origin: string, data: unknown, source: unknown) {
  window.dispatchEvent(
    new MessageEvent("message", {
      origin,
      data,
      source: source as MessageEventSource,
    }),
  );
}
function start(
  popup: ReturnType<typeof fakePopup>,
  picker: (opts: {
    pickerUrl: string;
    token: string;
    developerKey: string;
    appId: string;
    open: typeof window.open;
  }) => Promise<unknown> = pickSpreadsheet,
) {
  const open = vi.fn(() => popup as unknown as Window);
  const p = picker({
    pickerUrl: URL_,
    token: "tok",
    developerKey: "key",
    appId: "app",
    open: open as unknown as typeof window.open,
  });
  return { p, open };
}

const ID = "1AbCdEfGhIjKlMnOpQrS";

/** Sends `ready` and returns the nonce the client put in `init`. */
function ready(popup: ReturnType<typeof fakePopup>): string {
  emit(ORIGIN, { type: "sh-picker:ready" }, popup);
  const init = popup.postMessage.mock.calls[0]?.[0] as { nonce: string };
  return init.nonce;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const R = (type: string, nonce: string, extra: object = {}) => ({
  type,
  nonce,
  ...extra,
});

describe("pickSpreadsheet", () => {
  it("sends init with a fresh nonce to the picker origin after ready", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    expect(popup.postMessage).not.toHaveBeenCalled();
    const nonce = ready(popup);
    expect(popup.postMessage).toHaveBeenCalledWith(
      {
        type: "sh-picker:init",
        nonce,
        token: "tok",
        developerKey: "key",
        appId: "app",
        mode: "spreadsheet",
      },
      ORIGIN,
    );
    expect(nonce).toMatch(/^[0-9a-f-]{36}$/);
    emit(ORIGIN, R("sh-picker:cancel", nonce), popup);
    await expect(p).resolves.toBeNull();
  });

  it("uses a different nonce for every pick", async () => {
    const a = fakePopup();
    const first = start(a);
    const n1 = ready(a);
    emit(ORIGIN, R("sh-picker:cancel", n1), a);
    await first.p;
    const b = fakePopup();
    const second = start(b);
    const n2 = ready(b);
    emit(ORIGIN, R("sh-picker:cancel", n2), b);
    await second.p;
    expect(n1).not.toBe(n2);
  });

  it("resolves the picked file", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    const nonce = ready(popup);
    emit(
      ORIGIN,
      R("sh-picker:result", nonce, { fileId: ID, name: "Jobs" }),
      popup,
    );
    await expect(p).resolves.toEqual({ fileId: ID, name: "Jobs" });
  });

  it("a reply with another nonce is ignored", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    const nonce = ready(popup);
    emit(
      ORIGIN,
      R("sh-picker:result", "stale-nonce", { fileId: ID, name: "x" }),
      popup,
    );
    emit(ORIGIN, { type: "sh-picker:result", fileId: ID, name: "x" }, popup);
    emit(ORIGIN, R("sh-picker:cancel", "stale-nonce"), popup);
    emit(ORIGIN, R("sh-picker:error", "stale-nonce", { message: "m" }), popup);
    emit(ORIGIN, R("sh-picker:cancel", nonce), popup);
    await expect(p).resolves.toBeNull();
  });

  it("a fileId with a slash is ignored", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    const nonce = ready(popup);
    for (const fileId of ["../../etc/passwd/xxx", "a/b/c/d/e/f/g/h", 5, "x"])
      emit(ORIGIN, R("sh-picker:result", nonce, { fileId, name: "x" }), popup);
    emit(ORIGIN, R("sh-picker:cancel", nonce), popup);
    await expect(p).resolves.toBeNull();
  });

  it("ignores replies that arrive before ready", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    emit(ORIGIN, R("sh-picker:cancel", "anything"), popup);
    popup.closed = true;
    const assertion = expect(p).rejects.toMatchObject({
      code: "PickerUnavailable",
    });
    await vi.advanceTimersByTimeAsync(501);
    await assertion;
  });

  it("ignores messages from other origins", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    emit("https://evil.example", { type: "sh-picker:ready" }, popup);
    expect(popup.postMessage).not.toHaveBeenCalled();
    const nonce = ready(popup);
    emit(
      "https://evil.example",
      R("sh-picker:result", nonce, { fileId: ID, name: "x" }),
      popup,
    );
    emit(ORIGIN, R("sh-picker:cancel", nonce), popup);
    await expect(p).resolves.toBeNull();
  });

  it("ignores messages from a different window", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    emit(ORIGIN, { type: "sh-picker:ready" }, {});
    expect(popup.postMessage).not.toHaveBeenCalled();
    const nonce = ready(popup);
    emit(ORIGIN, R("sh-picker:result", nonce, { fileId: ID, name: "x" }), {});
    emit(ORIGIN, R("sh-picker:cancel", nonce), popup);
    await expect(p).resolves.toBeNull();
  });

  it("a popup closed after ready with no reply is a cancel", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    ready(popup);
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(501);
    await expect(p).resolves.toBeNull();
  });

  it("a popup closed before ready is a PickerUnavailable error", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    popup.closed = true;
    const assertion = expect(p).rejects.toMatchObject({
      code: "PickerUnavailable",
    });
    await vi.advanceTimersByTimeAsync(501);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("no ready within 15 s rejects PickerUnavailable and closes the popup", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    const assertion = expect(p).rejects.toSatisfy(
      (e) => e instanceof TrackerError && e.code === "PickerUnavailable",
    );
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS - 1);
    expect(popup.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    expect(popup.close).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    // The guard is free again.
    const again = fakePopup();
    const next = start(again);
    emit(ORIGIN, { type: "sh-picker:ready" }, again);
    emit(
      ORIGIN,
      R(
        "sh-picker:cancel",
        (again.postMessage.mock.calls[0]?.[0] as { nonce: string }).nonce,
      ),
      again,
    );
    await expect(next.p).resolves.toBeNull();
  });

  it("ready within the window stops the 15 s timer", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    const nonce = ready(popup);
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS + 1000);
    expect(popup.close).not.toHaveBeenCalled();
    emit(ORIGIN, R("sh-picker:cancel", nonce), popup);
    await expect(p).resolves.toBeNull();
  });

  it("stops listening and polling after settling", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    const nonce = ready(popup);
    emit(ORIGIN, R("sh-picker:cancel", nonce), popup);
    await p;
    expect(vi.getTimerCount()).toBe(0);
    popup.postMessage.mockClear();
    emit(ORIGIN, { type: "sh-picker:ready" }, popup);
    expect(popup.postMessage).not.toHaveBeenCalled();
  });

  it("rejects PopupBlocked when the popup is blocked", async () => {
    await expect(
      pickSpreadsheet({
        pickerUrl: URL_,
        token: "t",
        developerKey: "k",
        appId: "a",
        open: (() => null) as unknown as typeof window.open,
      }),
    ).rejects.toMatchObject({ code: "PopupBlocked" });
  });

  it("a stale close timer cannot reset the guard of a newer pick", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    const nonce = ready(popup);
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(500);
    emit(
      ORIGIN,
      R("sh-picker:result", nonce, { fileId: ID, name: "Jobs" }),
      popup,
    );
    await expect(p).resolves.toEqual({ fileId: ID, name: "Jobs" });
    const next = fakePopup();
    const second = start(next);
    const n2 = ready(next);
    await vi.advanceTimersByTimeAsync(1);
    const third = start(fakePopup());
    await expect(third.p).rejects.toThrow(/already/i);
    emit(ORIGIN, R("sh-picker:cancel", n2), next);
    await second.p;
  });

  it("rejects a second call while one is in flight, then allows a new one", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    const nonce = ready(popup);
    const second = start(fakePopup(), pickFolder);
    await expect(second.p).rejects.toThrow(/already/i);
    expect(second.open).not.toHaveBeenCalled();
    emit(ORIGIN, R("sh-picker:cancel", nonce), popup);
    await p;
    const again = fakePopup();
    const third = start(again);
    emit(ORIGIN, R("sh-picker:cancel", ready(again)), again);
    await expect(third.p).resolves.toBeNull();
  });

  it("rejects with the picker's message on sh-picker:error and frees the guard", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    const nonce = ready(popup);
    emit(ORIGIN, R("sh-picker:error", nonce, { message: "Boom" }), popup);
    await expect(p).rejects.toMatchObject({
      code: "PickerUnavailable",
      message: "Boom",
    });
    expect(popup.close).toHaveBeenCalled();
    const again = fakePopup();
    const next = start(again);
    emit(ORIGIN, R("sh-picker:cancel", ready(again)), again);
    await expect(next.p).resolves.toBeNull();
  });

  it("uses a generic message when the error carries an empty one, and ignores foreign origins", async () => {
    const popup = fakePopup();
    const { p } = start(popup);
    const nonce = ready(popup);
    emit(
      "https://evil.example",
      R("sh-picker:error", nonce, { message: "x" }),
      popup,
    );
    emit(ORIGIN, R("sh-picker:error", nonce, { message: "" }), popup);
    await expect(p).rejects.toThrow(/failed to load/i);
  });
});

describe("pickFolder", () => {
  it("sends init with mode: folder after ready", async () => {
    const popup = fakePopup();
    const { p } = start(popup, pickFolder);
    const nonce = ready(popup);
    expect(popup.postMessage).toHaveBeenCalledWith(
      {
        type: "sh-picker:init",
        nonce,
        token: "tok",
        developerKey: "key",
        appId: "app",
        mode: "folder",
      },
      ORIGIN,
    );
    emit(ORIGIN, R("sh-picker:cancel", nonce), popup);
    await expect(p).resolves.toBeNull();
  });

  it("resolves the picked folder", async () => {
    const popup = fakePopup();
    const { p } = start(popup, pickFolder);
    const nonce = ready(popup);
    emit(
      ORIGIN,
      R("sh-picker:result", nonce, { fileId: ID, name: "Job search" }),
      popup,
    );
    await expect(p).resolves.toEqual({ folderId: ID, name: "Job search" });
  });
});
