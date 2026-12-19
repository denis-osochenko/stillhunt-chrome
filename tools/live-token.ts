import { fileURLToPath } from "node:url";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const VARS = [
  "LIVE_GOOGLE_CLIENT_ID",
  "LIVE_GOOGLE_CLIENT_SECRET",
  "LIVE_GOOGLE_REFRESH_TOKEN",
] as const;

/** Trades the live-test refresh token for a short-lived access token. Errors never carry the response body. */
export async function exchangeRefreshToken(
  env: Record<string, string | undefined>,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const v = (k: (typeof VARS)[number]) => env[k]?.trim() ?? "";
  const missing = VARS.filter((k) => !v(k));
  if (missing.length > 0)
    throw new Error(`live-token: missing ${missing.join(", ")}`);
  const res = await fetchFn(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: v("LIVE_GOOGLE_CLIENT_ID"),
      client_secret: v("LIVE_GOOGLE_CLIENT_SECRET"),
      refresh_token: v("LIVE_GOOGLE_REFRESH_TOKEN"),
    }).toString(),
  });
  if (res.status !== 200)
    throw new Error(`live-token: token endpoint answered ${res.status}`);
  const json = (await res.json()) as { access_token?: unknown };
  if (typeof json.access_token !== "string" || json.access_token === "")
    throw new Error("live-token: reply has no access_token");
  return json.access_token;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  exchangeRefreshToken(process.env).then(
    (token) => console.log(token),
    (e: Error) => {
      console.error(e.message);
      process.exit(1);
    },
  );
}
