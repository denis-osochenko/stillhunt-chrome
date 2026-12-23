/** The Google side of onboarding: every `services.auth` and `services.pick` call. Errors propagate to the controller. */
import {
  MAX_NAME_LENGTH,
  PICKER_API_KEY,
  PICKER_APP_ID,
  PICKER_URL,
} from "@/config";
import type { StatusMode } from "@/tracker/types";
import type { Services } from "@/ui/shared/services";
import { sheetUrlOf as urlOfSheet } from "@/ui/shared/sheet-url";
import type { Folder, PickedFile, Result, Storage } from "./types";

type Google = Pick<Services, "auth" | "pick">;

/** The stored sign-in has expired: the controller routes to the sign-in step. */
export const SIGN_IN_NEEDED = Symbol("sign-in-needed");

const isCode = (e: unknown, code: string) =>
  (e as { code?: string } | null)?.code === code;

/** Silent check: resolves when a token is valid now, rejects otherwise. */
export const checkSession = ({ auth }: Google): Promise<unknown> =>
  auth.getToken(false);

/** Interactive sign-in; rejects with a cancel error (see `isSignInCancelled`) when the user backs out. */
export const signIn = ({ auth }: Google): Promise<unknown> =>
  auth.getToken(true);

export const isSignInCancelled = (e: unknown) => isCode(e, "SignInCancelled");

export const signOut = ({ auth }: Google): Promise<void> => auth.signOut();

/** A valid token, or SIGN_IN_NEEDED when it expired. */
async function freshToken({ auth }: Google) {
  try {
    return await auth.getToken(false);
  } catch (e) {
    if (isCode(e, "AuthExpired")) return SIGN_IN_NEEDED;
    throw e;
  }
}

async function withPicker<T>(
  g: Google,
  run: (args: PickerArgs) => Promise<T>,
): Promise<T | typeof SIGN_IN_NEEDED> {
  const token = await freshToken(g);
  if (token === SIGN_IN_NEEDED) return SIGN_IN_NEEDED;
  return run({
    pickerUrl: PICKER_URL,
    token,
    developerKey: PICKER_API_KEY,
    appId: PICKER_APP_ID,
  });
}
type PickerArgs = Parameters<Services["pick"]["folder"]>[0];

/** The chosen folder; null when the Picker closed without a choice. */
export const chooseFolder = (g: Google) =>
  withPicker<Folder | null>(g, (a) => g.pick.folder(a));

/** The chosen spreadsheet; null when the Picker closed without a choice. */
export const chooseSpreadsheet = (g: Google) =>
  withPicker<PickedFile | null>(g, (a) => g.pick.spreadsheet(a));

const withDiscard = <T extends object>(p: T, d: boolean) =>
  d ? { ...p, discardPending: true } : p;

/** The `tracker.create` request for the create form. */
export const createRequest = (
  form: { statusMode: StatusMode; name: string; folder: Folder | null },
  discard: boolean,
) =>
  withDiscard(
    {
      type: "google-sheets" as const,
      statusMode: form.statusMode,
      title: form.name.trim(),
      ...(form.folder ? { folderId: form.folder.folderId } : {}),
    },
    discard,
  );

/** The `tracker.create` request for a picked Excel file. */
export const createFileRequest = (
  form: { statusMode: StatusMode },
  fileId: string,
  discard: boolean,
) =>
  withDiscard(
    { type: "excel" as const, statusMode: form.statusMode, fileId },
    discard,
  );

/** The `tracker.open` request for a picked spreadsheet or Excel file. */
export const openRequest = (
  file: PickedFile,
  discard: boolean,
  type: Storage = "google-sheets",
) =>
  withDiscard(
    {
      type,
      fileId: file.fileId,
      name: file.name.slice(0, MAX_NAME_LENGTH),
    },
    discard,
  );

/** The spreadsheet behind a connected tracker; null when there is none. */
export function sheetUrlOf(result: Result | null): string | null {
  const s = result?.snapshot;
  return s?.backend === "google-sheets" && s.source
    ? urlOfSheet(s.source.id)
    : null;
}
