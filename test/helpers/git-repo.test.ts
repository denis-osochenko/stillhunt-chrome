import { afterEach, describe, expect, it, vi } from "vitest";

// On a GitHub runner these point at the live job's files; a script run by a
// test must not write the fixture release notes into the real step summary.
const RUNNER_FILES = [
  "GITHUB_STEP_SUMMARY",
  "GITHUB_OUTPUT",
  "GITHUB_ENV",
  "GITHUB_PATH",
  "GITHUB_STATE",
];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("GIT_ENV", () => {
  it("drops the runner's command files", async () => {
    for (const name of RUNNER_FILES) vi.stubEnv(name, `/runner/${name}`);
    vi.resetModules();
    const { GIT_ENV } = await import("./git-repo");
    for (const name of RUNNER_FILES) expect(GIT_ENV[name]).toBeUndefined();
  });

  it("keeps the rest of the environment", async () => {
    vi.stubEnv("STILLHUNT_PROBE", "kept");
    vi.resetModules();
    const { GIT_ENV } = await import("./git-repo");
    expect(GIT_ENV.STILLHUNT_PROBE).toBe("kept");
    expect(GIT_ENV.GIT_CONFIG_GLOBAL).toBe("/dev/null");
  });
});
