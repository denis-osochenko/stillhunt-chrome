import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { extensionIdFromKey } from "./extension-id";

// Throwaway key, public half only. Expected ID computed independently with:
//   base64 -d < tools/fixtures/test-key.pub.b64 | openssl dgst -sha256 -hex      (first 32 hex digits: 4a82ab340545ba0a00ec23950cf90330)
//   echo 4a82ab340545ba0a00ec23950cf90330 | tr '0-9a-f' 'a-p'
const key = fs
  .readFileSync(path.resolve(__dirname, "fixtures/test-key.pub.b64"), "utf8")
  .trim();

describe("extensionIdFromKey", () => {
  it("matches the independently computed ID", () => {
    expect(extensionIdFromKey(key)).toBe("ekickldeafeflkakaaomcdjfampjadda");
  });
  it("tolerates surrounding whitespace", () => {
    expect(extensionIdFromKey(`\n${key}\n`)).toBe(
      "ekickldeafeflkakaaomcdjfampjadda",
    );
  });
});

describe("npm run extension-id", () => {
  it("reads WXT_EXTENSION_KEY from .env.local", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "..", "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };
    const args = (pkg.scripts["extension-id"] ?? "").split(" ").slice(1);
    args[args.length - 1] = path.resolve(__dirname, "extension-id.ts");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "extid-"));
    fs.writeFileSync(
      path.join(dir, ".env.local"),
      `WXT_EXTENSION_KEY=${key}\n`,
    );
    const env = { ...process.env };
    delete env.WXT_EXTENSION_KEY;
    const out = execFileSync(process.execPath, args, { cwd: dir, env });
    expect(out.toString().trim()).toBe("ekickldeafeflkakaaomcdjfampjadda");
  });
});
