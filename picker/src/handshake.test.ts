import { describe, it, expect, vi } from "vitest";
import { createPickerHandshake } from "./handshake";

const EXT = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const INIT = {
  type: "sh-picker:init",
  nonce: "n1",
  token: "t",
  developerKey: "k",
  appId: "a",
  mode: "spreadsheet",
};

function setup() {
  const opener = { postMessage: vi.fn() } as unknown as Window;
  const win = Object.assign(new EventTarget(), { close: vi.fn() });
  const onInit = vi.fn();
  const hs = createPickerHandshake({
    allowedOrigins: [EXT],
    opener,
    onInit,
    win: win as unknown as Window,
  });
  const send = (origin: string, data: unknown, source: unknown = opener) =>
    win.dispatchEvent(
      Object.assign(new Event("message"), { origin, data, source }),
    );
  return { opener, win, onInit, hs, send };
}

describe("picker handshake", () => {
  it("posts ready to the extension origin on start, never '*'", () => {
    const { opener, hs } = setup();
    hs.start();
    expect(opener.postMessage).toHaveBeenCalledWith(
      { type: "sh-picker:ready" },
      EXT,
    );
    expect(
      vi
        .mocked(opener.postMessage)
        .mock.calls.every((c) => (c[1] as unknown) !== "*"),
    ).toBe(true);
  });

  it("accepts init from an allowed origin", () => {
    const { hs, send, onInit } = setup();
    hs.start();
    send(EXT, INIT);
    expect(onInit).toHaveBeenCalledWith(INIT);
  });

  it("passes mode folder through to onInit", () => {
    const { hs, send, onInit } = setup();
    hs.start();
    send(EXT, { ...INIT, mode: "folder" });
    expect(onInit).toHaveBeenCalledWith({ ...INIT, mode: "folder" });
  });

  it("ignores init with an unknown mode and keeps listening", () => {
    const { hs, send, onInit } = setup();
    hs.start();
    send(EXT, { ...INIT, mode: "drive" });
    send(EXT, { ...INIT, mode: 1 });
    expect(onInit).not.toHaveBeenCalled();
    send(EXT, INIT);
    expect(onInit).toHaveBeenCalledTimes(1);
  });

  it("ignores init from a non-allowed origin", () => {
    const { hs, send, onInit } = setup();
    hs.start();
    send("https://evil.example", INIT);
    expect(onInit).not.toHaveBeenCalled();
  });

  it("ignores init that does not come from the opener", () => {
    const { hs, send, onInit } = setup();
    hs.start();
    send(EXT, INIT, {});
    expect(onInit).not.toHaveBeenCalled();
  });

  it("ignores malformed init", () => {
    const { hs, send, onInit } = setup();
    hs.start();
    send(EXT, { type: "sh-picker:init", token: "t" });
    send(EXT, { type: "other" });
    send(EXT, null);
    expect(onInit).not.toHaveBeenCalled();
  });

  it("done posts the result to the extension origin only, then closes", () => {
    const { opener, win, hs, send } = setup();
    hs.start();
    send(EXT, INIT);
    hs.done({ fileId: "f1", name: "Jobs" });
    expect(opener.postMessage).toHaveBeenLastCalledWith(
      { type: "sh-picker:result", nonce: "n1", fileId: "f1", name: "Jobs" },
      EXT,
    );
    expect(win.close).toHaveBeenCalled();
  });

  it("done before any init sends nothing to unverified origins", () => {
    const { opener, hs } = setup();
    hs.start();
    vi.mocked(opener.postMessage).mockClear();
    hs.done(null);
    expect(opener.postMessage).toHaveBeenCalledWith(
      { type: "sh-picker:cancel", nonce: "" },
      EXT,
    );
    expect(
      vi
        .mocked(opener.postMessage)
        .mock.calls.every((c) => (c[1] as unknown) !== "*"),
    ).toBe(true);
  });

  it("stops listening after the first valid init", () => {
    const { hs, send, onInit } = setup();
    hs.start();
    send(EXT, INIT);
    send(EXT, INIT);
    expect(onInit).toHaveBeenCalledTimes(1);
  });

  it("ignores init after done", () => {
    const { hs, send, onInit } = setup();
    hs.start();
    hs.done(null);
    send(EXT, INIT);
    expect(onInit).not.toHaveBeenCalled();
  });

  it("with several allowed origins, the result goes to the one that sent init", () => {
    const other = "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba";
    const opener = { postMessage: vi.fn() } as unknown as Window;
    const win = Object.assign(new EventTarget(), { close: vi.fn() });
    const hs = createPickerHandshake({
      allowedOrigins: [EXT, other],
      opener,
      onInit: vi.fn(),
      win: win as unknown as Window,
    });
    hs.start();
    win.dispatchEvent(
      Object.assign(new Event("message"), {
        origin: other,
        data: INIT,
        source: opener,
      }),
    );
    hs.done({ fileId: "f", name: "n" });
    expect(opener.postMessage).toHaveBeenLastCalledWith(
      { type: "sh-picker:result", nonce: "n1", fileId: "f", name: "n" },
      other,
    );
  });

  it("fail posts sh-picker:error to the verified origin, never '*', then closes", () => {
    const { opener, win, hs, send } = setup();
    hs.start();
    send(EXT, INIT);
    hs.fail("Could not load the Google Picker");
    expect(opener.postMessage).toHaveBeenLastCalledWith(
      {
        type: "sh-picker:error",
        nonce: "n1",
        message: "Could not load the Google Picker",
      },
      EXT,
    );
    expect(win.close).toHaveBeenCalled();
  });

  it("cancel echoes the nonce from init", () => {
    const { opener, hs, send } = setup();
    hs.start();
    send(EXT, INIT);
    hs.done(null);
    expect(opener.postMessage).toHaveBeenLastCalledWith(
      { type: "sh-picker:cancel", nonce: "n1" },
      EXT,
    );
  });

  it("ignores init after fail", () => {
    const { hs, send, onInit } = setup();
    hs.start();
    hs.fail("x");
    send(EXT, INIT);
    expect(onInit).not.toHaveBeenCalled();
  });
});
