import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Release version and notes: release HLD §3, §4. The tests build throwaway
// repos and run the real git-cliff binary against the repo's cliff.toml.

// The developer's global git config signs commits; the tests must not inherit
// it (and must not write to the developer's config either).
const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

const REPO_ROOT = path.resolve(__dirname, "..");
const GIT_CLIFF = path.join(REPO_ROOT, "node_modules", ".bin", "git-cliff");

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const git = (cwd: string, args: string[]): void => {
  execFileSync("git", args, { cwd, env: GIT_ENV, stdio: "pipe" });
};

type Commit = string | [subject: string, body: string];

// A throwaway repo: `feat: init` tagged `opts.tag`, then `commits` on top.
// With `tagAfter`, the tag lands after that many of the given commits.
const repo = (
  commits: Commit[],
  opts: { tag: string; tagAfter?: number },
): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stillhunt-cliff-"));
  tempDirs.push(dir);
  git(dir, ["init", "--quiet"]);
  git(dir, ["config", "user.name", "Stillhunt Tests"]);
  git(dir, ["config", "user.email", "tests@stillhunt.example"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  git(dir, ["config", "tag.gpgsign", "false"]);
  git(dir, ["commit", "--allow-empty", "-m", "feat: init"]);
  if (opts.tagAfter === undefined) {
    git(dir, ["tag", opts.tag]);
  }
  commits.forEach((commit, i) => {
    if (opts.tagAfter !== undefined && i === opts.tagAfter) {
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

const cliff = (args: string[], cwd: string): string =>
  execFileSync(
    GIT_CLIFF,
    ["--config", path.join(REPO_ROOT, "cliff.toml"), ...args],
    { cwd, env: GIT_ENV, encoding: "utf8" },
  ).trim();

describe("release version bumps", () => {
  const cases: Array<{
    name: string;
    tag: string;
    commits: Commit[];
    expected: string;
  }> = [
    {
      name: "other types bump patch",
      tag: "v0.1.1",
      commits: ["docs: a", "test: b"],
      expected: "v0.1.2",
    },
    {
      name: "feat bumps minor, fixes ignored",
      tag: "v1.2.3",
      commits: [...Array.from({ length: 10 }, () => "fix: a"), "feat: b"],
      expected: "v1.3.0",
    },
    {
      name: "`!` bumps major on 0.x",
      tag: "v0.4.2",
      commits: ["refactor!: a", "feat: b"],
      expected: "v1.0.0",
    },
    {
      name: "footer bumps major",
      tag: "v1.0.0",
      commits: [["fix: a", "BREAKING CHANGE: b"]],
      expected: "v2.0.0",
    },
    {
      name: "unconventional subject bumps patch",
      tag: "v0.1.1",
      commits: ["update readme"],
      expected: "v0.1.2",
    },
    {
      name: "bump commits alone release nothing",
      tag: "v0.1.1",
      commits: ["chore(release): v0.1.1 (#20)"],
      expected: "v0.1.1",
    },
  ];

  for (const c of cases) {
    it(`prints ${c.expected} for: ${c.name}`, () => {
      const dir = repo(c.commits, { tag: c.tag });
      expect(cliff(["--bumped-version"], dir)).toBe(c.expected);
    });
  }
});

describe("release notes", () => {
  const notesArgs = ["--unreleased", "--tag", "v1.0.0", "--strip", "all"];

  it("groups and formats the notes exactly", () => {
    const dir = repo(
      [
        "feat(linkedin): keep x (#15)",
        "fix: y (#16)",
        "chore(release): v0.1.1 (#17)",
        "build(deps): z (#11)",
        "feat!: w (#18)",
      ],
      { tag: "v0.1.1" },
    );
    expect(cliff(notesArgs, dir)).toBe(`### Breaking changes

- w (#18)

### Features

- **linkedin:** keep x (#15)

### Bug fixes

- y (#16)

### Other

- **deps:** z (#11)`);
  });

  it("omits empty groups and keeps Bug fixes before Other", () => {
    const dir = repo(["fix: y", "ci: z"], { tag: "v0.1.1" });
    const notes = cliff(notesArgs, dir);
    expect(notes).toBe(`### Bug fixes

- y

### Other

- z`);
    expect(notes).not.toContain("Breaking changes");
    expect(notes).not.toContain("Features");
  });
});
