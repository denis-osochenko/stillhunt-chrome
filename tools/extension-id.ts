import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

/** Chrome extension ID from the base64 DER public key: first 32 hex digits of SHA-256, 0-f mapped to a-p. */
export function extensionIdFromKey(base64Key: string): string {
  const der = Buffer.from(base64Key.trim(), "base64");
  const hex = createHash("sha256").update(der).digest("hex").slice(0, 32);
  return [...hex]
    .map((c) => String.fromCharCode("a".charCodeAt(0) + parseInt(c, 16)))
    .join("");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const key = process.argv[2] ?? process.env.WXT_EXTENSION_KEY;
  if (!key) {
    console.error(
      "extension-id: pass the base64 public key as an argument or set WXT_EXTENSION_KEY",
    );
    process.exit(1);
  }
  console.log(extensionIdFromKey(key));
}
