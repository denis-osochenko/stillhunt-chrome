import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Throwaway git repos for the release tests. The developer's global git config
// signs commits; the tests must not inherit it (nor write to it). Nor the
// runner's command files: the release scripts would append the fixture notes
// to the live job's step summary.
const RUNNER_FILES = new Set([
  "GITHUB_STEP_SUMMARY",
  "GITHUB_OUTPUT",
  "GITHUB_ENV",
  "GITHUB_PATH",
  "GITHUB_STATE",
]);

export const GIT_ENV: NodeJS.ProcessEnv = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !RUNNER_FILES.has(k)),
  ),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

export const REPO_ROOT = path.resolve(__dirname, "..", "..");

const tempDirs: string[] = [];

// Registers a temp dir for removal by cleanupTemp().
export const makeTemp = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

// Call from afterEach in every test file that makes repos or temp dirs.
export const cleanupTemp = (): void => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

export const git = (cwd: string, args: string[]): void => {
  execFileSync("git", args, { cwd, env: GIT_ENV, stdio: "pipe" });
};

export type Commit = string | [subject: string, body: string];

// A throwaway repo: `feat: init`, tagged `opts.tag` (no tag when omitted),
// then `commits` on top. With `tagAfter`, the tag lands after that many of
// the given commits.
export const repo = (
  commits: Commit[],
  opts: { tag?: string; tagAfter?: number } = {},
): string => {
  const dir = makeTemp("stillhunt-repo-");
  git(dir, ["init", "--quiet"]);
  git(dir, ["config", "user.name", "Stillhunt Tests"]);
  git(dir, ["config", "user.email", "tests@stillhunt.example"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  git(dir, ["config", "tag.gpgsign", "false"]);
  git(dir, ["commit", "--allow-empty", "-m", "feat: init"]);
  if (opts.tag !== undefined && opts.tagAfter === undefined) {
    git(dir, ["tag", opts.tag]);
  }
  commits.forEach((commit, i) => {
    if (opts.tag !== undefined && opts.tagAfter === i) {
      git(dir, ["tag", opts.tag]);
    }
    const [subject, body] =
      typeof commit === "string" ? [commit, undefined] : commit;
    const args = ["commit", "--allow-empty", "-m", subject];
    if (body !== undefined) {
      args.push("-m", body);
    }
    git(dir, args);
  });
  return dir;
};
