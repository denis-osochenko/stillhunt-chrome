import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  cpSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { extensionIdFromKey } from "./extension-id";

let dir: string;
let envFile: string;
let seedDir: string;
let seedRun!: ReturnType<typeof run>;

function run(
  extra: string[] = [],
  env: Record<string, string> = {},
  skipBuild = true,
  base = dir,
) {
  return spawnSync(
    "bash",
    [
      "tools/setup.sh",
      "--yes",
      "--skip-install",
      ...(skipBuild ? ["--skip-build"] : []),
      ...extra,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        STILLHUNT_DIR: path.join(base, "keys"),
        ENV_FILE: path.join(base, ".env.local"),
        WXT_EXTENSION_KEY: "",
        ...env,
      },
    },
  );
}

const read = () => readFileSync(envFile, "utf8");
const get = (k: string) =>
  read().match(new RegExp(`^${k}=(.*)$`, "m"))?.[1] ?? "";
const seedGet = (k: string) =>
  readFileSync(path.join(seedDir, ".env.local"), "utf8").match(
    new RegExp(`^${k}=(.*)$`, "m"),
  )?.[1] ?? "";

function seedKeys() {
  cpSync(path.join(seedDir, "keys"), path.join(dir, "keys"), {
    recursive: true,
  });
}

beforeAll(() => {
  seedDir = mkdtempSync(path.join(tmpdir(), "setup-seed-"));
  seedRun = run([], {}, true, seedDir);
});
afterAll(() => rmSync(seedDir, { recursive: true, force: true }));

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "setup-test-"));
  envFile = path.join(dir, ".env.local");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("tools/setup.sh", () => {
  it("creates env file, key and a matching extension key", () => {
    expect(seedRun.status).toBe(0);
    expect(existsSync(path.join(seedDir, "keys/key.pem"))).toBe(true);
    const key = seedGet("WXT_EXTENSION_KEY");
    expect(key.length).toBeGreaterThan(100);
    expect(seedRun.stdout).toContain(
      `Extension ID: ${extensionIdFromKey(key)}`,
    );
  });

  it("is idempotent and keeps existing values", () => {
    seedKeys();
    writeFileSync(envFile, "WXT_GOOGLE_CLIENT_ID=mine\n");
    expect(run().status).toBe(0);
    const key = get("WXT_EXTENSION_KEY");
    expect(key).toBe(seedGet("WXT_EXTENSION_KEY"));
    expect(run().status).toBe(0);
    expect(get("WXT_EXTENSION_KEY")).toBe(key);
    expect(get("WXT_GOOGLE_CLIENT_ID")).toBe("mine");
    expect(read().match(/^WXT_EXTENSION_KEY=/gm)).toHaveLength(1);
  });

  it("an unreadable key.pem fails with a message and writes no extension key", () => {
    mkdirSync(path.join(dir, "keys"));
    writeFileSync(path.join(dir, "keys/key.pem"), "not a key\n");
    const r = run();
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/Could not read the public key/);
    expect(r.stdout).not.toContain("Wrote WXT_EXTENSION_KEY");
    expect(get("WXT_EXTENSION_KEY")).toBe("");
  });

  it("builds even when WXT_PICKER_URL is unset", () => {
    seedKeys();
    const r = run(
      [],
      { BUILD_CMD: "echo BUILD_RAN", WXT_PICKER_URL: "" },
      false,
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("BUILD_RAN");
    expect(r.stdout).not.toContain("Skipped");
  });

  it("rejects unknown options", () => {
    const r = run(["--nope"]);
    expect(r.status).toBe(2);
  });

  it("a value with a backslash is stored unchanged", () => {
    const value = "a\\nb\\\\c";
    writeFileSync(envFile, "EXISTING=1\n");
    const fn = path.join(dir, "env-set.sh");
    const r = spawnSync(
      "bash",
      [
        "-c",
        `sed -n '/^env_set() {/,/^}/p' tools/setup.sh > "$1"
source "$1"
ENV_FILE="$2"; shift 2
env_set "$@"`,
        "bash",
        fn,
        envFile,
        "MY_KEY",
        value,
      ],
      { encoding: "utf8" },
    );
    expect(r.status).toBe(0);
    expect(read()).toBe(`EXISTING=1\nMY_KEY=${value}\n`);
  });

  it("a bad extension key prints the reason and exits 1", () => {
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "node"), "#!/bin/sh\nexit 1\n", {
      mode: 0o755,
    });
    const fn = path.join(dir, "derive-ext-id.sh");
    const r = spawnSync(
      "bash",
      [
        "-c",
        `sed -n '/^derive_extension_id() {/,/^}/p' tools/setup.sh > "$1"
source "$1"
WXT_EXTENSION_KEY=not-a-key derive_extension_id`,
        "bash",
        fn,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      },
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(
      "Could not derive the extension ID from WXT_EXTENSION_KEY.",
    );
  });
});
