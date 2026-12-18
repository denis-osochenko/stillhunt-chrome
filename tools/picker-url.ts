import { DEV_PICKER_URL, PROD_PICKER_URL } from "../src/config";

export { DEV_PICKER_URL, PROD_PICKER_URL };

/**
 * Picker URL for a build. Unset or blank: dev uses localhost, a build the published page. An explicit
 * value wins, but a build requires https, because the extension hands an OAuth token to that origin.
 */
export function resolvePickerUrl(
  raw: string | undefined,
  command: "build" | "serve",
): string {
  const value = raw?.trim() ?? "";
  if (command === "serve") return value || DEV_PICKER_URL;
  if (!value) return PROD_PICKER_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`WXT_PICKER_URL is not a valid URL: ${value}`);
  }
  if (url.protocol !== "https:") {
    throw new Error(
      `WXT_PICKER_URL must be https for a production build (got ${url.protocol}//${url.host}).`,
    );
  }
  return value;
}
