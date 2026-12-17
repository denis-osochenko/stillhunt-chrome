export const PRODUCT_NAME = "Stillhunt";
/** Longest tracker or file name the RPC validators accept; the set-up form caps its input at this. */
export const MAX_NAME_LENGTH = 200;
export const STORAGE_PREFIX = "sh";

export function storageKey(name: string): string {
  return `${STORAGE_PREFIX}:${name}`;
}

export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/drive.file";
/** Lets the extension learn which Google account signed in (an ID number only). */
export const OPENID_SCOPE = "openid";
export const GOOGLE_SCOPES: readonly string[] = [OPENID_SCOPE, GOOGLE_SCOPE];
export const PICKER_URL: string =
  import.meta.env.WXT_PICKER_URL || "http://localhost:5174/";
export const PICKER_API_KEY: string = import.meta.env.WXT_PICKER_API_KEY ?? "";
export const PICKER_APP_ID: string = import.meta.env.WXT_PICKER_APP_ID ?? "";
// wxt.config.ts imports this file under Node, where import.meta.env is undefined: hence `?.`.
export const SITE_URL: string =
  import.meta.env?.WXT_SITE_URL ||
  "https://denis-osochenko.github.io/stillhunt-chrome/";
export const REPO_URL = "https://github.com/denis-osochenko/stillhunt-chrome";
