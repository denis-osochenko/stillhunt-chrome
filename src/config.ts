export const PRODUCT_NAME = "Stillhunt";
/** Longest tracker or file name the RPC validators accept; the set-up form caps its input at this. */
export const MAX_NAME_LENGTH = 200;
/** Longest file name a file system allows: the name of an Excel tracker is its file's. */
export const MAX_FILE_NAME_LENGTH = 255;
export const STORAGE_PREFIX = "sh";

export function storageKey(name: string): string {
  return `${STORAGE_PREFIX}:${name}`;
}

export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/drive.file";
/** Lets the extension learn which Google account signed in (an ID number only). */
export const OPENID_SCOPE = "openid";
export const GOOGLE_SCOPES: readonly string[] = [OPENID_SCOPE, GOOGLE_SCOPE];
export const DEV_PICKER_URL = "http://localhost:5174/";
export const PROD_PICKER_URL =
  "https://denis-osochenko.github.io/stillhunt-chrome/picker/";
// Only `wxt` (serve) defaults to localhost; every build defaults to the published page.
export const PICKER_URL: string =
  import.meta.env?.WXT_PICKER_URL?.trim() ||
  (import.meta.env?.COMMAND === "serve" ? DEV_PICKER_URL : PROD_PICKER_URL);
export const PICKER_API_KEY: string = import.meta.env.WXT_PICKER_API_KEY ?? "";
export const PICKER_APP_ID: string = import.meta.env.WXT_PICKER_APP_ID ?? "";
export const SITE_URL: string =
  import.meta.env?.WXT_SITE_URL ||
  "https://denis-osochenko.github.io/stillhunt-chrome/";
export const REPO_URL = "https://github.com/denis-osochenko/stillhunt-chrome";
export const SITE_REQUEST_URL = `${REPO_URL}/issues/new?template=job_site_request.yml`;
export const ADD_SITE_URL = `${REPO_URL}/blob/main/CONTRIBUTING.md#adding-a-job-site`;
