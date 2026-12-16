import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(__dirname, "..", "..");

// Tests walk source trees while lint-rules.test.ts temporarily creates and
// deletes untracked stub modules under src/; walking the filesystem directly
// races with that. Git-tracked files are stable, so list those instead.
export function trackedFiles(dir: string): string[] {
  return execFileSync("git", ["ls-files", "-z", "--", dir], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
}
