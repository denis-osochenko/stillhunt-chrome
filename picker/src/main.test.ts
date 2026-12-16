// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrap, show } from "./main";
import type { InitMessage } from "./protocol";

const MSG_INIT: InitMessage = {
  type: "sh-picker:init",
  nonce: "n1",
  token: "t",
  developerKey: "k",
  appId: "a",
  mode: "spreadsheet",
};

function stubApi() {
  const w = window as unknown as Record<string, unknown>;
  w.gapi = {
    load: (_n: string, o: { callback: () => void }) => o.callback(),
  };
  return w;
}

/** Document whose api.js script "loads" at once. */
function loadedDoc(): Document {
  const script: { onload?: () => void } = {};
  return {
    title: "",
    body: document.body,
    getElementById: (id: string) => document.getElementById(id),
    createElement: () => script,
    head: { appendChild: () => queueMicrotask(() => script.onload?.()) },
  } as unknown as Document;
}

beforeEach(() => {
  document.body.innerHTML = '<p id="status">Waiting</p>';
  document.body.className = "";
});
afterEach(() => {
  const w = window as unknown as Record<string, unknown>;
  delete w.gapi;
  delete w.google;
});

describe("show", () => {
  it("a failure while building the picker is reported to the opener", async () => {
    stubApi(); // window.google is missing: building throws a TypeError
    const handshake = { done: vi.fn(), fail: vi.fn() };
    await show(MSG_INIT, handshake, loadedDoc());
    expect(handshake.fail).toHaveBeenCalledTimes(1);
    expect(handshake.fail.mock.calls[0]?.[0]).toEqual(expect.any(String));
    expect(document.body.classList.contains("idle")).toBe(true);
    expect(document.getElementById("status")?.textContent).not.toBe("Waiting");
  });

  it("a load failure is reported with its message", async () => {
    const handshake = { done: vi.fn(), fail: vi.fn() };
    const doc = {
      ...loadedDoc(),
      head: {
        appendChild: () => {
          throw new Error("blocked");
        },
      },
    } as unknown as Document;
    await show(MSG_INIT, handshake, doc);
    expect(handshake.fail).toHaveBeenCalledWith("blocked");
  });

  it("shows the picker and forwards the picked file and cancel", async () => {
    const w = stubApi();
    let cb: ((d: unknown) => void) | undefined;
    const visible = vi.fn();
    class Builder {
      addView() {
        return this;
      }
      setOAuthToken() {
        return this;
      }
      setDeveloperKey() {
        return this;
      }
      setAppId() {
        return this;
      }
      setTitle() {
        return this;
      }
      setCallback(f: (d: unknown) => void) {
        cb = f;
        return this;
      }
      build() {
        return { setVisible: visible };
      }
    }
    class View {
      setMode() {
        return this;
      }
    }
    w.google = {
      picker: {
        PickerBuilder: Builder,
        DocsView: View,
        ViewId: {},
        DocsViewMode: {},
        Action: { PICKED: "picked", CANCEL: "cancel" },
      },
    };
    const handshake = { done: vi.fn(), fail: vi.fn() };
    await show(MSG_INIT, handshake, loadedDoc());
    expect(visible).toHaveBeenCalledWith(true);
    expect(document.getElementById("status")?.textContent).toBe("");
    cb?.({ action: "picked", docs: [{ id: "f1", name: "Jobs" }] });
    expect(handshake.done).toHaveBeenLastCalledWith({
      fileId: "f1",
      name: "Jobs",
    });
    cb?.({ action: "cancel" });
    expect(handshake.done).toHaveBeenLastCalledWith(null);
  });
});

describe("bootstrap", () => {
  it("without an opener, says so and stops the waiting animation", () => {
    bootstrap(["chrome-extension://abcdefghijklmnopabcdefghijklmnop"], {
      opener: null,
    } as unknown as Window);
    expect(document.getElementById("status")?.textContent).toBe(
      "Open this page from the extension.",
    );
    expect(document.body.classList.contains("idle")).toBe(true);
  });

  it("with an opener, posts ready to the allowed origin", () => {
    const origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
    const opener = { postMessage: vi.fn() };
    const win = Object.assign(new EventTarget(), { opener });
    bootstrap([origin], win as unknown as Window);
    expect(opener.postMessage).toHaveBeenCalledWith(
      { type: "sh-picker:ready" },
      origin,
    );
  });
});
