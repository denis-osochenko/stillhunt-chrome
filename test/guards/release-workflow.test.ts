import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  stepIndex,
  workflow,
  workflowFiles,
  type Job,
  type Step,
} from "../helpers/workflow";

const wf = workflow("release.yml");
const file = path.resolve(__dirname, "../../.github/workflows/release.yml");
const source = fs.readFileSync(file, "utf8");
// Whole document, for keys the helper's types do not carry (concurrency, env).
const workflowRaw = () => parse(source) as Record<string, unknown>;

const jobOf = (name: string): Job => {
  const job = wf.jobs[name];
  if (!job) throw new Error(`missing job ${name}`);
  return job;
};
const build = jobOf("build");
const release = jobOf("release");
const store = jobOf("store");
const bump = jobOf("bump-pr");

const allSteps = Object.values(wf.jobs).flatMap((j) => j.steps);
const runs = allSteps.flatMap((s) => (s.run === undefined ? [] : [s.run]));

// Index of the step whose `run` or `uses` contains the text.
const at = (job: Job, text: string) =>
  stepIndex(
    job,
    (s) => (s.run ?? "").includes(text) || (s.uses ?? "").includes(text),
  );
const stepOf = (job: Job, text: string): Step => {
  const s = job.steps[at(job, text)];
  if (!s) throw new Error(`no step ${text}`);
  return s;
};
const allRuns = (job: Job) => job.steps.map((s) => s.run ?? "").join("\n");

// Every string in a parsed value, with the key path leading to it.
function strings(v: unknown, path: string[] = []): [string[], string][] {
  if (typeof v === "string") return [[path, v]];
  if (Array.isArray(v))
    return v.flatMap((x, i) => strings(x, [...path, `${i}`]));
  if (v && typeof v === "object")
    return Object.entries(v).flatMap(([k, x]) => strings(x, [...path, k]));
  return [];
}

const input = (name: string) =>
  (wf.on.workflow_dispatch as { inputs: Record<string, unknown> }).inputs[name];

describe("release workflow: shape", () => {
  it("is only workflow_dispatch with version, dry_run and store inputs", () => {
    expect(Object.keys(wf.on)).toEqual(["workflow_dispatch"]);
    const inputs = (wf.on.workflow_dispatch as { inputs: object }).inputs;
    expect(Object.keys(inputs).sort()).toEqual(["dry_run", "store", "version"]);
    expect(input("version")).toMatchObject({ type: "string", default: "" });
    expect(input("dry_run")).toMatchObject({ type: "boolean", default: false });
    expect(input("store")).toMatchObject({ type: "boolean", default: true });
  });

  it("has jobs build, release, store, bump-pr", () => {
    expect(Object.keys(wf.jobs)).toEqual([
      "build",
      "release",
      "store",
      "bump-pr",
    ]);
  });

  it("grants contents: read at workflow level and serialises runs", () => {
    expect(wf.permissions).toEqual({ contents: "read" });
    expect(workflowRaw().concurrency).toEqual({
      group: "release",
      "cancel-in-progress": false,
    });
  });

  it("never uses ${{ }} inside run scripts", () => {
    expect(runs.length).toBeGreaterThan(0);
    for (const body of runs) expect(body).not.toContain("${{");
  });

  it("never interpolates secrets outside env mappings", () => {
    const hits = strings(workflowRaw()).filter(([, v]) =>
      v.includes("secrets."),
    );
    expect(hits.length).toBeGreaterThan(0);
    for (const [path, value] of hits) {
      const key = path[path.length - 1] ?? "";
      expect(path[path.length - 2], path.join(".")).toBe("env");
      expect(key, path.join(".")).toMatch(/^WXT_[A-Z_]+$/);
      expect(value, path.join(".")).toBe(`\${{ secrets.${key} }}`);
    }
  });
});

describe("release workflow: build", () => {
  it("is read-only and exports the version", () => {
    expect(build.permissions).toEqual({ contents: "read" });
    const outputs = build.raw.outputs as Record<string, string>;
    expect(Object.keys(outputs)).toContain("version");
  });

  it("refuses refs other than main, first", () => {
    const first = build.steps[0]?.run ?? "";
    expect(first).toContain("GITHUB_REF");
    expect(first).toContain("refs/heads/main");
    expect(first).toContain("exit 1");
  });

  it("checks out full history without credentials or cache", () => {
    const checkout = stepOf(build, "actions/checkout@");
    expect(checkout.uses).toMatch(/^actions\/checkout@v\d+$/);
    expect(checkout.with).toEqual({
      "fetch-depth": 0,
      "persist-credentials": false,
    });
    for (const j of Object.values(wf.jobs))
      for (const s of j.steps) expect(s.with ?? {}).not.toHaveProperty("cache");
  });

  it("computes the version and notes through scripts, then stamps in the runner", () => {
    const version = stepOf(build, "release-version.sh");
    expect(version.run).toBe(".github/scripts/release-version.sh");
    expect(version.env).toEqual({ INPUT_VERSION: "${{ inputs.version }}" });
    const stamp = stepOf(build, "npm version");
    expect(stamp.run).toBe(
      'npm version "$VERSION" --no-git-tag-version --allow-same-version',
    );
    expect(stamp.env).toEqual({
      VERSION: "${{ steps.version.outputs.version }}",
    });
    const notes = stepOf(build, "release-notes.sh");
    expect(notes.run).toBe(
      'mkdir -p .output && .github/scripts/release-notes.sh "$VERSION" .output/notes.md',
    );
    expect(at(build, "release-version.sh")).toBeLessThan(
      at(build, "npm version"),
    );
  });

  it("keeps no multi-line script in the workflow", () => {
    for (const body of runs) expect(body.trim()).not.toContain("\n");
  });

  it("runs version < gate < zip < upload in order", () => {
    const order = [
      "release-version.sh",
      "npm audit --omit=dev --audit-level=high",
      "npm run typecheck",
      "npm run lint",
      "npm run format:check",
      "npm run build",
      "npm run coverage",
      "npm run check:bundle",
      "npm run zip",
      "release-notes.sh",
      "actions/upload-artifact@",
    ].map((s) => at(build, s));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(at(build, "npm ci")).toBeLessThan(at(build, "release-version.sh"));
    expect(at(build, "npm version")).toBeLessThan(at(build, "npm run build"));
  });

  it("passes the WXT secrets to the zip step through env", () => {
    const zip = stepOf(build, "npm run zip");
    for (const k of [
      "WXT_GOOGLE_CLIENT_ID",
      "WXT_PICKER_API_KEY",
      "WXT_PICKER_APP_ID",
    ]) {
      expect(zip.env?.[k]).toBe(`\${{ secrets.${k} }}`);
    }
    expect(zip.env?.WXT_PICKER_URL).toBe("${{ vars.WXT_PICKER_URL }}");
  });

  it("uploads zip and notes as artifact 'release' including hidden files", () => {
    const upload = stepOf(build, "actions/upload-artifact@");
    expect(upload.uses).toBe("actions/upload-artifact@v7");
    expect(upload.with?.name).toBe("release");
    const paths = String(upload.with?.path).split("\n").filter(Boolean);
    expect(paths).toEqual([".output/*-chrome.zip", ".output/notes.md"]);
    expect(upload.with?.["include-hidden-files"]).toBe(true);
    expect(upload.with?.["if-no-files-found"]).toBe("error");
  });
});

describe("release workflow: release", () => {
  it("writes contents, skips dry runs, runs no npm or checkout", () => {
    expect(release.permissions).toEqual({ contents: "write" });
    expect(release.if).toContain("!inputs.dry_run");
    for (const s of release.steps) {
      expect(s.run ?? "").not.toMatch(/\bnpm\b|\bnpx\b/);
      expect(s.uses ?? "").not.toMatch(/actions\/checkout|setup-node/);
    }
  });

  it("downloads the artifact and creates the release from notes.md", () => {
    const dl = stepOf(release, "actions/download-artifact@");
    expect(dl.uses).toMatch(/^actions\/download-artifact@v(?:[4-9]|\d{2})$/);
    const create = stepOf(release, "gh release create");
    for (const s of [
      'gh release create "v$VERSION"',
      '--target "$GITHUB_SHA"',
      "--notes-file",
      '--title "v$VERSION"',
      '--repo "$GITHUB_REPOSITORY"',
    ]) {
      expect(create.run).toContain(s);
    }
    expect(allRuns(release)).not.toContain("--generate-notes");
    expect(create.env?.VERSION).toBe("${{ needs.build.outputs.version }}");
    expect(at(release, "download-artifact@")).toBeLessThan(
      at(release, "gh release create"),
    );
  });
});

describe("release workflow: store", () => {
  it("has id-token only, after release, unless skipped", () => {
    expect(store.permissions).toEqual({
      contents: "read",
      "id-token": "write",
    });
    expect(store.if).toContain("inputs.store");
    expect(store.if).toContain("!inputs.dry_run");
    expect(store.needs).toContain("release");
  });

  it("does not run the wxt toolchain while holding tokens", () => {
    expect(allRuns(store)).not.toContain("wxt submit");
  });

  it("installs dependencies without scripts", () => {
    const installs = store.steps
      .map((s) => s.run ?? "")
      .filter((r) => /^npm ci\b/.test(r));
    expect(installs).toEqual(["npm ci --ignore-scripts"]);
  });

  it("signs in keylessly and submits a staged publish", () => {
    const auth = stepOf(store, "google-github-actions/auth@");
    expect(auth.uses).toBe(
      "google-github-actions/auth@9f7340860df7cdfaba9f643d21e26ff0024a5e77",
    );
    expect(auth.with).toEqual({
      workload_identity_provider: "${{ vars.GCP_WIF_PROVIDER }}",
      service_account: "${{ vars.GCP_SERVICE_ACCOUNT }}",
      token_format: "access_token",
      access_token_scopes: "https://www.googleapis.com/auth/chromewebstore",
      create_credentials_file: false,
    });
    const submit = stepOf(store, "npx publish-extension --chrome-zip");
    expect(submit.env).toEqual({
      CHROME_API_VERSION: "v2",
      CHROME_PUBLISH_TYPE: "STAGED_PUBLISH",
      CHROME_EXTENSION_ID: "${{ vars.CWS_EXTENSION_ID }}",
      CHROME_PUBLISHER_ID: "${{ vars.CWS_PUBLISHER_ID }}",
      CHROME_SERVICE_ACCOUNT_ACCESS_TOKEN:
        "${{ steps.auth.outputs.access_token }}",
    });
    expect(at(store, "google-github-actions/auth@")).toBeLessThan(
      at(store, "npx publish-extension"),
    );
  });
});

describe("release workflow: bump-pr", () => {
  it("writes via API only, after release, runs no npm", () => {
    expect(bump.permissions).toEqual({
      contents: "write",
      "pull-requests": "write",
      actions: "write",
    });
    expect(bump.if).toContain("!inputs.dry_run");
    expect(bump.needs).toContain("release");
    for (const s of bump.steps) {
      expect(s.run ?? "").not.toMatch(/\bnpm\b|\bnpx\b/);
      expect(s.uses ?? "").not.toMatch(/setup-node|download-artifact/);
    }
  });

  it("bumps main with jq and opens a signed PR, then dispatches ci", () => {
    const checkout = stepOf(bump, "actions/checkout@");
    expect(checkout.with).toEqual({
      ref: "main",
      "persist-credentials": false,
    });
    const set = stepOf(bump, "bump-version.sh");
    expect(set.run).toBe('.github/scripts/bump-version.sh "$VERSION"');
    const cpr = stepOf(bump, "peter-evans/create-pull-request@");
    expect(cpr.uses).toBe(
      "peter-evans/create-pull-request@197560e40247a4a511e4a792e6dbcfbcabd37b03",
    );
    const w = cpr.with ?? {};
    expect(w["sign-commits"]).toBe(true);
    expect(String(w.branch)).toMatch(/^release\/v/);
    expect(String(w.title)).toMatch(/^chore\(release\): v/);
    expect(String(w["commit-message"])).toMatch(/^chore\(release\): v/);
    expect(w["delete-branch"]).toBe(true);
    expect(String(w["add-paths"]).split("\n").filter(Boolean)).toEqual([
      "package.json",
      "package-lock.json",
    ]);
    const ci = stepOf(bump, "gh workflow run");
    expect(ci.run).toBe(
      'gh workflow run ci.yml --repo "$GITHUB_REPOSITORY" --ref "release/v$VERSION"',
    );
    expect(ci.if).toContain("steps.cpr.outputs.pull-request-head-sha != ''");
    expect(allRuns(bump)).not.toMatch(/\bjq\b/);
    expect(at(bump, "bump-version.sh")).toBeLessThan(
      at(bump, "create-pull-request@"),
    );
    expect(at(bump, "create-pull-request@")).toBeLessThan(
      at(bump, "gh workflow run"),
    );
  });
});

describe("workflow actions policy", () => {
  it("pins every non-actions/ action by 40-hex SHA with a version comment", () => {
    const uses = allSteps.flatMap((s) => (s.uses ? [s.uses] : []));
    expect(uses.length).toBeGreaterThan(0);
    const external = uses.filter((u) => !u.startsWith("actions/"));
    expect(external.map((u) => u.split("@")[0])).toEqual([
      "google-github-actions/auth",
      "peter-evans/create-pull-request",
    ]);
    for (const u of external) expect(u).toMatch(/@[0-9a-f]{40}$/);
    // Comments are not in the parsed tree: check the version comment in the source.
    const lines = source
      .split("\n")
      .filter((l) => /uses: /.test(l) && !/uses: actions\//.test(l));
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(l).toMatch(/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });
});

describe("workflow permissions across files", () => {
  it("only release and bump-pr write; id-token only in store", () => {
    const perms = (j: Job) => Object.entries(j.permissions ?? {});
    const writers = Object.entries(wf.jobs)
      .filter(([, j]) =>
        perms(j).some(
          ([k, v]) =>
            ["contents", "pull-requests", "actions"].includes(k) &&
            v === "write",
        ),
      )
      .map(([n]) => n);
    expect(writers).toEqual(["release", "bump-pr"]);
    const idTokens = Object.entries(wf.jobs)
      .filter(([, j]) => j.permissions?.["id-token"] === "write")
      .map(([n]) => n);
    expect(idTokens).toEqual(["store"]);
    const grants = (file: string) => {
      const w = workflow(file);
      return [
        w.permissions ?? {},
        ...Object.values(w.jobs).map((j) => j.permissions ?? {}),
      ].flatMap((p) => Object.values(p));
    };
    expect(grants("ci.yml")).not.toContain("write");
    expect(workflowFiles()).toContain("pages.yml");
    const pages = workflow("pages.yml");
    const contents = [
      pages.permissions,
      ...Object.values(pages.jobs).map((j) => j.permissions),
    ].map((p) => p?.contents);
    expect(contents).not.toContain("write");
  });
});
