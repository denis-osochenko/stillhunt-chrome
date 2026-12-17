import "./picker.css";
import { createPickerHandshake, type PickerHandshake } from "./handshake";
import {
  buildView,
  loadGoogleApi,
  loadPicker,
  type GooglePicker,
} from "./google-picker";
import type { InitMessage } from "./protocol";

/** Replaced by picker/vite.config.ts at build time; undefined under Vitest. */
declare const __PICKER_ALLOWED_ORIGINS__: string[] | undefined;

const FOLDER_TITLE = "Choose a folder for your tracker";

/** Shows `text` and stops the waiting animation: nothing more is loading. */
export function settle(text: string, doc: Document = document): void {
  const status = doc.getElementById("status");
  if (status) status.textContent = text;
  doc.body.classList.add("idle");
}

/** Everything after the handshake. Any failure is shown and reported to the opener. */
export async function show(
  msg: InitMessage,
  handshake: Pick<PickerHandshake, "done" | "fail">,
  doc: Document = document,
): Promise<void> {
  try {
    await loadGoogleApi(doc);
    await loadPicker();
    const g = (window as unknown as { google: { picker: GooglePicker } }).google
      .picker;
    const builder = new g.PickerBuilder()
      .addView(buildView(g, msg.mode))
      .setOAuthToken(msg.token)
      .setDeveloperKey(msg.developerKey)
      .setAppId(msg.appId);
    if (msg.mode === "folder") {
      doc.title = FOLDER_TITLE;
      builder.setTitle(FOLDER_TITLE);
    }
    builder
      .setCallback((data) => {
        const picked = data.docs?.[0];
        if (data.action === g.Action.PICKED && picked) {
          handshake.done({ fileId: picked.id, name: picked.name });
        } else if (data.action === g.Action.CANCEL) {
          handshake.done(null);
        }
      })
      .build()
      .setVisible(true);
    settle("", doc);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed to load";
    settle(message, doc);
    handshake.fail(message);
  }
}

/** Wires the page: waits for the extension's init, or says how to open it. */
export function bootstrap(
  allowedOrigins: string[],
  win: Window = window,
  doc: Document = document,
): void {
  if (!win.opener) {
    settle("Open this page from the extension.", doc);
    return;
  }
  const handshake: PickerHandshake = createPickerHandshake({
    allowedOrigins,
    opener: win.opener as Window,
    onInit: (msg) => void show(msg, handshake, doc),
    win,
  });
  handshake.start();
}

if (typeof __PICKER_ALLOWED_ORIGINS__ !== "undefined")
  bootstrap(__PICKER_ALLOWED_ORIGINS__);
