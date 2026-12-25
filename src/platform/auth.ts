import { browser } from "wxt/browser";
import { GOOGLE_SCOPE, GOOGLE_SCOPES } from "@/config";
import { TrackerError, unsentError } from "@/errors";
import { readKey, removeKey, STORAGE_KEYS, writeKey } from "./storage";

const CANCELLED = /did not approve|cancell?ed/i;

/**
 * Access token for drive.file (HLD §6.1). Non-interactive with no token (or any failure) means
 * the user must sign in again. An interactive call also checks the token with Google: after the
 * grant is revoked Chrome can keep returning its cached token, which then fails every Drive
 * call, so a rejected token is dropped (with the whole cache) and sign-in is asked for once more.
 *
 * Account binding: the sign-in window lets the user pick any Google account, but a later call
 * without an account uses the Chrome profile's account (or the first web account) and fails with
 * "OAuth2 not granted or revoked" when that is a different one. So an interactive sign-in asks
 * for `openid` too, reads the account ID (`sub`) from tokeninfo and stores it locally; silent
 * calls pass it as `account`. The ID is used only with chrome.identity, never logged or sent.
 */
export async function getToken(interactive: boolean): Promise<string> {
  const token = await requestToken(interactive);
  if (!interactive) return token;
  const first = await checkToken(token);
  if (first.usable) {
    await rememberAccount(first.sub);
    return token;
  }
  await dropToken(token);
  await browser.identity.clearAllCachedAuthTokens();
  const fresh = await requestToken(true);
  const second = await checkToken(fresh);
  if (second.usable) {
    await rememberAccount(second.sub);
    return fresh;
  }
  await dropToken(fresh);
  throw new TrackerError(
    "AuthExpired",
    "Google rejected the sign-in token. Remove the app at myaccount.google.com/connections and sign in again.",
  );
}

interface TokenCheck {
  usable: boolean;
  /** The Google account ID, when tokeninfo returned one. */
  sub?: string;
}

/** Unusable only when Google says the token is invalid (400/401); throttling, 5xx, timeouts and network errors do not block sign-in. */
async function checkToken(token: string): Promise<TokenCheck> {
  try {
    // POST: the token stays out of the URL (logs, proxies, history).
    const res = await fetch("https://oauth2.googleapis.com/tokeninfo", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `access_token=${encodeURIComponent(token)}`,
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 400 || res.status === 401) return { usable: false };
    if (!res.ok) return { usable: true };
    const body: unknown = await res.json();
    const sub = (body as { sub?: unknown } | null)?.sub;
    return typeof sub === "string" && sub
      ? { usable: true, sub }
      : { usable: true };
  } catch {
    return { usable: true };
  }
}

async function readAccount(): Promise<string | undefined> {
  const stored = await readKey<unknown>("local", STORAGE_KEYS.account);
  const id = (stored as { id?: unknown } | null | undefined)?.id;
  return typeof id === "string" && id ? id : undefined;
}

/** Keeps the stored account when tokeninfo gave no ID. */
async function rememberAccount(sub: string | undefined): Promise<void> {
  if (sub) await writeKey("local", STORAGE_KEYS.account, { id: sub });
}

async function requestToken(interactive: boolean): Promise<string> {
  let result: unknown;
  try {
    const id = interactive ? undefined : await readAccount();
    result = await browser.identity.getAuthToken(
      id
        ? { interactive, scopes: [...GOOGLE_SCOPES], account: { id } }
        : {
            interactive,
            // No stored account (signed in before it was kept): the old single scope still matches.
            scopes: interactive ? [...GOOGLE_SCOPES] : [GOOGLE_SCOPE],
          },
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "Google sign-in failed";
    // Chrome words a declined or closed sign-in window as "The user did not
    // approve access." / "...canceled...". Only an interactive call can be cancelled.
    if (interactive && CANCELLED.test(message))
      throw new TrackerError("SignInCancelled", message);
    throw unsentError("AuthExpired", message);
  }
  // MV3 returns { token, grantedScopes }; older typings return a string.
  const token =
    typeof result === "string"
      ? result
      : (result as { token?: string } | undefined)?.token;
  if (!token) throw unsentError("AuthExpired", "Not signed in to Google");
  return token;
}

export async function dropToken(token: string): Promise<void> {
  await browser.identity.removeCachedAuthToken({ token });
}

/** An account is stored here: someone signed in with Google and did not sign out. */
export async function hasAccount(): Promise<boolean> {
  return (await readKey<unknown>("local", STORAGE_KEYS.account)) !== undefined;
}

/** Revoke the cached token at Google (if any), then forget every cached token and the stored account. */
export async function signOut(): Promise<void> {
  let token: string | undefined;
  try {
    token = await getToken(false);
  } catch {
    token = undefined;
  }
  if (token) {
    try {
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }).toString(),
      });
    } catch {
      // Offline: still drop the local copy below.
    }
    await dropToken(token);
  }
  await browser.identity.clearAllCachedAuthTokens();
  await removeKey("local", STORAGE_KEYS.account);
}
