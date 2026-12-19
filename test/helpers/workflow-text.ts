import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";

const root = path.resolve(__dirname, "..", "..");

export const wf = (name: string): string =>
  fs.readFileSync(path.join(root, ".github", "workflows", name), "utf8");

// Text of a top-level job: from `  <name>:` to the next 2-space key.
export function job(text: string, name: string): string {
  const match = text.match(
    new RegExp(`^  ${name}:\\n((?:(?: {4,}.*)?\\n)*)`, "m"),
  );
  expect(match, `job ${name} exists`).not.toBeNull();
  return match?.[1] ?? "";
}

export function jobNames(text: string): string[] {
  const rest = text.slice(text.indexOf("\njobs:"));
  return (rest.match(/^ {2}[a-z][\w-]*:$/gm) ?? []).map((n) =>
    n.trim().replace(":", ""),
  );
}

// The top-level `permissions:` block runs from its key to the next
// top-level key (unindented line) or end of file.
export function permissionsBlock(text: string): string {
  const match = text.match(/^permissions:\n((?:[ \t]+.*\n?)*)/m);
  expect(match, "top-level permissions block exists").not.toBeNull();
  return match?.[1] ?? "";
}

// Job-level `permissions:` entries as a map.
export function permissionsOf(jobText: string): Record<string, string> {
  const block = jobText.match(/^ {4}permissions:\n((?: {6}\S.*\n)+)/m)?.[1];
  expect(block, "job permissions block exists").toBeDefined();
  return Object.fromEntries(
    (block ?? "")
      .split("\n")
      .filter(Boolean)
      .map((l) => l.trim().split(/:\s*/) as [string, string]),
  );
}
