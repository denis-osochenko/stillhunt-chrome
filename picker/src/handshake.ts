// Picker-page side of the postMessage handshake. The token and keys arrive over
// postMessage and stay in memory only.
import { MSG, isInit, type InitMessage } from "./protocol";

export interface HandshakeOptions {
  allowedOrigins: string[];
  opener: Window;
  onInit: (msg: InitMessage) => void;
  win?: Window;
}

export interface PickerHandshake {
  start(): void;
  done(result: { fileId: string; name: string } | null): void;
  fail(message: string): void;
}

export function createPickerHandshake({
  allowedOrigins,
  opener,
  onInit,
  win = window,
}: HandshakeOptions): PickerHandshake {
  /** Origin of the verified init sender; replies go only there. */
  let target = allowedOrigins[0] ?? "";
  let nonce = "";

  function onMessage(event: MessageEvent) {
    if (event.source !== opener) return;
    if (!allowedOrigins.includes(event.origin)) return;
    const d: unknown = event.data;
    if (!isInit(d)) return;
    // One init only: stop listening so a second one cannot replace the target.
    win.removeEventListener("message", onMessage);
    target = event.origin;
    nonce = d.nonce;
    onInit(d);
  }

  return {
    start() {
      win.addEventListener("message", onMessage);
      // Explicit target origins only, never '*'.
      for (const origin of allowedOrigins)
        opener.postMessage({ type: MSG.ready }, origin);
    },
    done(result) {
      win.removeEventListener("message", onMessage);
      opener.postMessage(
        result
          ? {
              type: MSG.result,
              nonce,
              fileId: result.fileId,
              name: result.name,
            }
          : { type: MSG.cancel, nonce },
        target,
      );
      win.close();
    },
    /** The picker could not load: tell the opener why, then close. */
    fail(message) {
      win.removeEventListener("message", onMessage);
      opener.postMessage({ type: MSG.error, nonce, message }, target);
      win.close();
    },
  };
}
