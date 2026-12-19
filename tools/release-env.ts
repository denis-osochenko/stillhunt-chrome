/** Problems that make an env unfit for a store release build. Empty list = fine. */
export function checkReleaseEnv(
  env: Record<string, string | undefined>,
): string[] {
  const problems: string[] = [];
  const get = (k: string) => env[k]?.trim() ?? "";

  const clientId = get("WXT_GOOGLE_CLIENT_ID");
  if (!clientId || clientId.includes("missing-client-id"))
    problems.push(
      "WXT_GOOGLE_CLIENT_ID is missing or a placeholder: set the real OAuth client ID.",
    );
  if (!get("WXT_PICKER_API_KEY")) problems.push("WXT_PICKER_API_KEY is empty.");
  if (!get("WXT_PICKER_APP_ID")) problems.push("WXT_PICKER_APP_ID is empty.");

  const raw = get("WXT_PICKER_URL");
  let url: URL | undefined;
  try {
    url = new URL(raw);
  } catch {
    url = undefined;
  }
  if (!url)
    problems.push(
      "WXT_PICKER_URL is missing or not a valid URL (needs https).",
    );
  else if (url.protocol !== "https:")
    problems.push(`WXT_PICKER_URL must be https (got ${url.protocol}).`);
  else if (url.hostname === "localhost" || url.hostname.endsWith(".invalid"))
    problems.push(`WXT_PICKER_URL must be a real host (got ${url.hostname}).`);
  if (get("WXT_E2E_GRANT_SITES"))
    problems.push("WXT_E2E_GRANT_SITES must not be set for a release.");
  return problems;
}

type Env = Record<string, string | undefined>;

/** A store build: WXT_RELEASE is "1" (surrounding whitespace ignored). */
export function isRelease(env: Env): boolean {
  return env.WXT_RELEASE?.trim() === "1";
}

/** Manifest `key`: dropped in a release build (the store assigns the ID), else the trimmed env value. */
export function extensionKey(env: Env): string | undefined {
  if (isRelease(env)) return undefined;
  return env.WXT_EXTENSION_KEY?.trim() || undefined;
}
