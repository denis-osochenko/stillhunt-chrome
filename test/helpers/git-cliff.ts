import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./git-repo";

// The git-cliff binary the release tests run (release HLD §3, §4).
export const GIT_CLIFF: string = path.join(
  REPO_ROOT,
  "node_modules",
  ".bin",
  "git-cliff",
);

// Fails fast with an actionable message when git-cliff is not installed.
export function requireGitCliff(): void {
  if (!fs.existsSync(GIT_CLIFF)) {
    throw new Error("git-cliff is not installed: run npm ci");
  }
}
