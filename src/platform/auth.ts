import { browser } from "wxt/browser";
import { GOOGLE_SCOPE } from "../config";
import { TrackerError, unsentError } from "../errors";

const CANCELLED = /did not approve|cancell?ed/i;

/**
 * Access token for drive.file. Non-interactive with no token (or any failure) means the user
 * must sign in again. An interactive call also checks the token with Google: after the grant is
 * revoked Chrome can keep returning its cached token, which then fails every Drive call, so a
 * rejected token is dropped (with the whole cache) and sign-in is asked for once more.
 */
export async function getToken(interactive: boolean): Promise<string> {
  const token = await requestToken(interactive);
  if (!interactive || (await tokenIsUsable(token))) return token;
  await dropToken(token);
  await browser.identity.clearAllCachedAuthTokens();
  const fresh = await requestToken(true);
  if (await tokenIsUsable(fresh)) return fresh;
  await dropToken(fresh);
  throw new TrackerError(
    "AuthExpired",
    "Google rejected the sign-in token. Remove the app at myaccount.google.com/connections and sign in again.",
  );
}

/** False only when Google says the token is invalid (400/401); throttling, 5xx, timeouts and network errors do not block sign-in. */
async function tokenIsUsable(token: string): Promise<boolean> {
  try {
    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(5000) },
    );
    return res.status !== 400 && res.status !== 401;
  } catch {
    return true;
  }
}

async function requestToken(interactive: boolean): Promise<string> {
  let result: unknown;
  try {
    result = await browser.identity.getAuthToken({
      interactive,
      scopes: [GOOGLE_SCOPE],
    });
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

/** Revoke the cached token at Google (if any), then forget every cached token. */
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
}
