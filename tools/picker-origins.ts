import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { extensionIdFromKey } from "./extension-id.ts";

const ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;

/** Origin of the committed TEST key; `serve` falls back to it, `build` never ships it. */
export function testKeyOrigin(): string {
  const key = readFileSync(
    fileURLToPath(new URL("./fixtures/test-key.pub.b64", import.meta.url)),
    "utf8",
  );
  return `chrome-extension://${extensionIdFromKey(key)}`;
}

/**
 * Extension origins the Picker page talks to: PICKER_ALLOWED_ORIGINS (comma-separated) plus the
 * origin of WXT_EXTENSION_KEY. A production build needs at least one; `serve` falls back to the
 * test key's origin.
 */
export function resolveAllowedOrigins(
  env: Record<string, string | undefined>,
  mode: "serve" | "build",
): string[] {
  const origins = (env.PICKER_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  for (const o of origins)
    if (!ORIGIN.test(o))
      throw new Error(
        `PICKER_ALLOWED_ORIGINS: "${o}" is not chrome-extension://<32 letters a-p>`,
      );
  const key = env.WXT_EXTENSION_KEY?.trim();
  if (key) origins.push(`chrome-extension://${extensionIdFromKey(key)}`);
  const unique = [...new Set(origins)];
  if (unique.length) return unique;
  if (mode === "serve") return [testKeyOrigin()];
  throw new Error(
    "No extension origin for the Picker page. Set PICKER_ALLOWED_ORIGINS=chrome-extension://<id> or WXT_EXTENSION_KEY (see CONTRIBUTING.md).",
  );
}
