// Loading and configuring Google's Picker (api.js). Pure helpers: no page state.
import type { PickerMode } from "./protocol";

export const LOAD_TIMEOUT_MS = 10000;

export interface GapiLoadOptions {
  callback: () => void;
  onerror: () => void;
  ontimeout: () => void;
  timeout: number;
}

interface GapiLike {
  load: (name: string, opts: GapiLoadOptions) => void;
}

/** The slice of `window.google.picker` this page uses. */
export interface GooglePicker {
  DocsView: new (viewId: unknown) => DocsViewLike;
  ViewId: { SPREADSHEETS: unknown; FOLDERS: unknown };
  DocsViewMode: { LIST: unknown };
  PickerBuilder: new () => PickerBuilderLike;
  Action: { PICKED: string; CANCEL: string };
}

export interface DocsViewLike {
  setMode(m: unknown): DocsViewLike;
  setIncludeFolders(v: boolean): DocsViewLike;
  setSelectFolderEnabled(v: boolean): DocsViewLike;
  setMimeTypes(m: string): DocsViewLike;
}

export interface PickerCallbackData {
  action: string;
  docs?: Array<{ id: string; name: string }>;
}

export interface PickerBuilderLike {
  addView(v: unknown): PickerBuilderLike;
  setOAuthToken(t: string): PickerBuilderLike;
  setDeveloperKey(k: string): PickerBuilderLike;
  setAppId(a: string): PickerBuilderLike;
  setTitle(t: string): PickerBuilderLike;
  setCallback(cb: (data: PickerCallbackData) => void): PickerBuilderLike;
  build(): { setVisible(v: boolean): void };
}

/** Loads api.js into `doc`; rejects on a load error or when it takes longer than `timeoutMs`. */
export function loadGoogleApi(
  doc: Pick<Document, "createElement"> & {
    head: Pick<HTMLElement, "appendChild">;
  } = document,
  timeoutMs = LOAD_TIMEOUT_MS,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = doc.createElement("script");
    const timer = setTimeout(
      () => reject(new Error("Loading the Google Picker timed out")),
      timeoutMs,
    );
    s.src = "https://apis.google.com/js/api.js";
    s.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    s.onerror = () => {
      clearTimeout(timer);
      reject(new Error("Could not load the Google Picker"));
    };
    try {
      doc.head.appendChild(s);
    } catch (e) {
      clearTimeout(timer);
      reject(
        e instanceof Error ? e : new Error("Could not load the Google Picker"),
      );
    }
  });
}

/** Asks gapi for the "picker" module. */
export function loadPicker(
  gapi: GapiLike = (window as unknown as { gapi: GapiLike }).gapi,
): Promise<void> {
  return new Promise((resolve, reject) => {
    gapi.load("picker", {
      callback: resolve,
      onerror: () => reject(new Error("Could not load the Google Picker")),
      timeout: LOAD_TIMEOUT_MS,
      ontimeout: () => reject(new Error("Loading the Google Picker timed out")),
    });
  });
}

/** Builds the DocsView for `mode`; `g` is window.google.picker. */
export function buildView(g: GooglePicker, mode: PickerMode): DocsViewLike {
  if (mode === "folder") {
    return new g.DocsView(g.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes("application/vnd.google-apps.folder")
      .setMode(g.DocsViewMode.LIST);
  }
  return new g.DocsView(g.ViewId.SPREADSHEETS).setMode(g.DocsViewMode.LIST);
}
