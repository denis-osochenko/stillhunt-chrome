import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  GIT_ENV,
  REPO_ROOT,
  cleanupTemp,
  git,
  makeTemp,
  repo,
} from "../helpers/git-repo";
import { requireGitCliff } from "../helpers/git-cliff";

// The shell scripts behind the release workflow: release HLD §3, §4, §6.
// Each runs for real with cwd = a throwaway repo.

beforeAll(requireGitCliff);

const SCRIPTS = path.join(REPO_ROOT, ".github", "scripts");
const script = (name: string) => path.join(SCRIPTS, name);

afterEach(cleanupTemp);

type Run = { status: number | null; out: string };

const run = (
  name: string,
  args: string[],
  cwd: string,
  env: Record<string, string> = {},
): Run => {
  const r = spawnSync("bash", [script(name), ...args], {
    cwd,
    env: { ...GIT_ENV, ...env },
    encoding: "utf8",
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};

describe("release-version.sh", () => {
  const version = (dir: string, input: string) => {
    const outFile = path.join(makeTemp("stillhunt-out-"), "output");
    fs.writeFileSync(outFile, "");
    const r = spawnSync("bash", [script("release-version.sh")], {
      cwd: dir,
      env: { ...GIT_ENV, INPUT_VERSION: input, GITHUB_OUTPUT: outFile },
      encoding: "utf8",
    });
    return {
      status: r.status,
      stdout: r.stdout,
      out: `${r.stdout}${r.stderr}`,
      output: fs.readFileSync(outFile, "utf8"),
    };
  };

  it("computes the version from commits", () => {
    const r = version(repo(["feat: a"], { tag: "v0.1.1" }), "");
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("0.2.0");
    expect(r.output).toBe("version=0.2.0\n");
  });

  it("takes an explicit greater version", () => {
    const r = version(repo(["fix: a"], { tag: "v0.1.1" }), "1.0.0");
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("1.0.0");
    expect(r.output).toBe("version=1.0.0\n");
  });

  it.each(["0.1.1", "0.1.0"])("rejects explicit %s not above v0.1.1", (v) => {
    const r = version(repo(["fix: a"], { tag: "v0.1.1" }), v);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`Version ${v} is not greater than v0.1.1`);
    expect(r.output).toBe("");
  });

  it.each(["v1.2.3", "1.2.3-rc.1"])("rejects %s as not X.Y.Z", (v) => {
    const r = version(repo(["fix: a"], { tag: "v0.1.1" }), v);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`Version '${v}' is not X.Y.Z`);
  });

  it("refuses when only bump commits follow the last tag", () => {
    const dir = repo(["chore(release): v0.1.1 (#20)"], { tag: "v0.1.1" });
    const r = version(dir, "");
    expect(r.status).toBe(1);
    expect(r.out).toContain("Nothing to release since v0.1.1");
  });

  it("refuses a tag that exists on a commit outside HEAD's history", () => {
    const dir = repo(["fix: a"], { tag: "v0.1.1" });
    git(dir, ["checkout", "--quiet", "-b", "side"]);
    git(dir, ["commit", "--allow-empty", "-m", "feat: side"]);
    git(dir, ["tag", "v0.2.0"]);
    git(dir, ["checkout", "--quiet", "-"]);
    const r = version(dir, "0.2.0");
    expect(r.status).toBe(1);
    expect(r.out).toContain("Tag v0.2.0 already exists");
  });

  it("accepts an explicit version in a repo without tags", () => {
    const r = version(repo(["feat: a"]), "0.1.0");
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("0.1.0");
    expect(r.output).toBe("version=0.1.0\n");
  });
});

describe("release-notes.sh", () => {
  const dir = () =>
    repo(["feat(x): keep (#1)", "fix: y (#2)"], { tag: "v0.1.1" });

  it("writes notes without leading blank lines", () => {
    const d = dir();
    const notes = path.join(d, "notes.md");
    const r = run("release-notes.sh", ["0.2.0", notes], d);
    expect(r.status).toBe(0);
    const text = fs.readFileSync(notes, "utf8");
    expect(text.startsWith("### ")).toBe(true);
    expect(text).toContain("- **x:** keep (#1)");
  });

  it("appends a titled copy to the step summary", () => {
    const d = dir();
    const notes = path.join(d, "notes.md");
    const summary = path.join(makeTemp("stillhunt-sum-"), "summary");
    fs.writeFileSync(summary, "");
    run("release-notes.sh", ["0.2.0", notes], d, {
      GITHUB_STEP_SUMMARY: summary,
    });
    const text = fs.readFileSync(summary, "utf8");
    expect(text.startsWith("## v0.2.0\n\n### ")).toBe(true);
    expect(text).toContain(fs.readFileSync(notes, "utf8"));
  });

  it("needs no step summary", () => {
    const d = dir();
    const r = run("release-notes.sh", ["0.2.0", path.join(d, "n.md")], d);
    expect(r.status).toBe(0);
  });
});

describe("bump-version.sh", () => {
  const fixture = () => {
    const d = makeTemp("stillhunt-bump-");
    fs.writeFileSync(
      path.join(d, "package.json"),
      `${JSON.stringify({ name: "x", version: "0.1.1", private: true }, null, 2)}\n`,
    );
    fs.writeFileSync(
      path.join(d, "package-lock.json"),
      `${JSON.stringify(
        {
          name: "x",
          version: "0.1.1",
          lockfileVersion: 3,
          packages: {
            "": { name: "x", version: "0.1.1" },
            a: { version: "0.1.1" },
          },
        },
        null,
        2,
      )}\n`,
    );
    return d;
  };

  it("sets the version fields and leaves the rest alone", () => {
    const d = fixture();
    const r = run("bump-version.sh", ["0.2.0"], d);
    expect(r.status).toBe(0);
    const pkg = fs.readFileSync(path.join(d, "package.json"), "utf8");
    const lock = fs.readFileSync(path.join(d, "package-lock.json"), "utf8");
    expect(pkg).toBe(
      `${JSON.stringify({ name: "x", version: "0.2.0", private: true }, null, 2)}\n`,
    );
    expect(lock).toBe(
      `${JSON.stringify(
        {
          name: "x",
          version: "0.2.0",
          lockfileVersion: 3,
          packages: {
            "": { name: "x", version: "0.2.0" },
            a: { version: "0.1.1" },
          },
        },
        null,
        2,
      )}\n`,
    );
    expect(fs.readdirSync(d).sort()).toEqual([
      "package-lock.json",
      "package.json",
    ]);
  });

  it("exits 2 without a version", () => {
    const r = run("bump-version.sh", [], fixture());
    expect(r.status).toBe(2);
  });
});

describe("script hygiene", () => {
  const files = fs
    .readdirSync(SCRIPTS)
    .filter((f) => f.endsWith(".sh"))
    .sort();

  it("covers the four scripts", () => {
    expect(files).toEqual([
      "bump-version.sh",
      "lint-workflows.sh",
      "release-notes.sh",
      "release-version.sh",
    ]);
  });

  it.each(files)("%s is executable in git with a strict header", (f) => {
    const ls = execFileSync("git", ["ls-files", "-s", `.github/scripts/${f}`], {
      cwd: REPO_ROOT,
      env: GIT_ENV,
      encoding: "utf8",
    });
    expect(ls.startsWith("100755 ")).toBe(true);
    const text = fs.readFileSync(script(f), "utf8");
    expect(text.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    expect(text).toContain("\nset -euo pipefail\n");
  });
});
