/**
 * Picker URL for a build. A production build must point at an https page, because the
 * extension hands an OAuth token to whatever origin this is. Dev keeps the localhost default.
 */
export const DEV_PICKER_URL = "http://localhost:5174/";

export function resolvePickerUrl(
  raw: string | undefined,
  command: "build" | "serve",
): string {
  const value = raw?.trim() ?? "";
  if (command === "serve") return value || DEV_PICKER_URL;
  if (!value) {
    throw new Error(
      "WXT_PICKER_URL is not set. A production build needs the https URL where picker/ is hosted (see CONTRIBUTING.md).",
    );
  }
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
