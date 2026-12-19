import { describe, expect, it } from "vitest";
import {
  job,
  jobNames,
  permissionsBlock,
  permissionsOf,
  wf,
} from "../helpers/workflow-text";

const text = wf("release.yml");
const build = job(text, "build");
const release = job(text, "release");
const store = job(text, "store");
const bump = job(text, "bump-pr");

// Bodies of every `run:` (single-line or block) in a workflow text.
function runBodies(src: string): string[] {
  const lines = src.split("\n");
  const out: string[] = [];
  lines.forEach((line, i) => {
    const m = line.match(/^(\s*)(?:- )?run:\s*(.*)$/);
    if (!m) return;
    if (/^[|>]/.test(m[2] ?? "")) {
      const indent = (m[1] ?? "").length;
      const body: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j] ?? "";
        if (l.trim() !== "" && l.search(/\S/) <= indent) break;
        body.push(l);
      }
      out.push(body.join("\n"));
    } else out.push(m[2] ?? "");
  });
  return out;
}

const at = (src: string, s: string) => {
  const i = src.indexOf(s);
  expect(i, `${s} present`).toBeGreaterThanOrEqual(0);
  return i;
};

describe("release workflow: shape", () => {
  it("is only workflow_dispatch with version, dry_run and store inputs", () => {
    const on = text.match(/^on:\n((?:[ \t]+.*\n?)*)/m)?.[1] ?? "";
    expect(on).toMatch(/^ {2}workflow_dispatch:$/m);
    expect(on.match(/^ {2}\S.*$/gm)).toHaveLength(1);
    expect(on).toMatch(/version:\n(?:.*\n)*? {8}type: string\n {8}default: ""/);
    expect(on).toMatch(
      /dry_run:\n(?:.*\n)*? {8}type: boolean\n {8}default: false/,
    );
    expect(on).toMatch(
      /store:\n(?:.*\n)*? {8}type: boolean\n {8}default: true/,
    );
    expect(text).not.toMatch(/^\s+(push|tags):/m);
  });

  it("has jobs build, release, store, bump-pr", () => {
    expect(jobNames(text)).toEqual(["build", "release", "store", "bump-pr"]);
  });

  it("grants contents: read at workflow level and serialises runs", () => {
    expect(permissionsBlock(text).trim()).toBe("contents: read");
    expect(text).toMatch(
      /^concurrency:\n {2}group: release\n {2}cancel-in-progress: false/m,
    );
  });

  it("never uses ${{ }} inside run scripts", () => {
    for (const body of runBodies(text)) expect(body).not.toContain("${{");
  });

  it("never interpolates secrets outside env mappings", () => {
    text.split("\n").forEach((line, i) => {
      if (/secrets\./.test(line)) {
        expect(line, `line ${i + 1}`).toMatch(
          /^\s+WXT_[A-Z_]+: \$\{\{ secrets\.WXT_[A-Z_]+ \}\}$/,
        );
      }
    });
  });
});

describe("release workflow: build", () => {
  it("is read-only and exports the version", () => {
    expect(permissionsOf(build)).toEqual({ contents: "read" });
    expect(build).toMatch(/^ {4}outputs:\n {6}version:/m);
  });

  it("refuses refs other than main, first", () => {
    const first = build.match(
      /steps:\n {6}- (?:name:.*\n {8})?run: (.*)\n {6}- /,
    );
    expect(first?.[1]).toContain("GITHUB_REF");
    expect(first?.[1]).toContain("refs/heads/main");
    expect(first?.[1]).toContain("exit 1");
  });

  it("checks out full history without credentials or cache", () => {
    expect(build).toMatch(
      /actions\/checkout@v\d+\n\s+with:\n(?:\s+#.*\n)?(?:\s+(?:fetch-depth: 0|persist-credentials: false)\n){2}/,
    );
    expect(build).toContain("fetch-depth: 0");
    expect(build).toContain("persist-credentials: false");
    expect(text).not.toMatch(/cache:/);
  });

  it("computes the version and notes through scripts, then stamps in the runner", () => {
    for (const s of [
      "run: .github/scripts/release-version.sh\n",
      "INPUT_VERSION: ${{ inputs.version }}",
      'run: npm version "$VERSION" --no-git-tag-version --allow-same-version\n',
      "VERSION: ${{ steps.version.outputs.version }}",
      'run: mkdir -p .output && .github/scripts/release-notes.sh "$VERSION" .output/notes.md\n',
    ]) {
      expect(build).toContain(s);
    }
    expect(at(build, "release-version.sh")).toBeLessThan(
      at(build, "npm version"),
    );
  });

  it("keeps no multi-line script in the workflow", () => {
    expect(text).not.toMatch(/run: [|>]/);
    for (const body of runBodies(text)) expect(body).not.toContain("\n");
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
    const zip =
      build.match(/- run: npm run zip\n((?:[ \t]+.*\n?)*)/)?.[1] ?? "";
    for (const k of [
      "WXT_GOOGLE_CLIENT_ID",
      "WXT_PICKER_API_KEY",
      "WXT_PICKER_APP_ID",
    ]) {
      expect(zip).toContain(`${k}: \${{ secrets.${k} }}`);
    }
    expect(zip).toContain("WXT_PICKER_URL: ${{ vars.WXT_PICKER_URL }}");
  });

  it("uploads zip and notes as artifact 'release' including hidden files", () => {
    const upload =
      build.match(/actions\/upload-artifact@v\d+\n((?:\s{8,}.*\n?)*)/)?.[1] ??
      "";
    expect(build).toContain("actions/upload-artifact@v7");
    expect(upload).toContain("name: release");
    expect(upload).toContain(".output/*-chrome.zip");
    expect(upload).toContain(".output/notes.md");
    expect(upload).toContain("include-hidden-files: true");
    expect(upload).toContain("if-no-files-found: error");
  });
});

describe("release workflow: release", () => {
  it("writes contents, skips dry runs, runs no npm or checkout", () => {
    expect(permissionsOf(release)).toEqual({ contents: "write" });
    expect(release).toMatch(/^ {4}if: .*!inputs\.dry_run/m);
    expect(release).not.toMatch(/\bnpm\b|\bnpx\b|actions\/checkout|setup-node/);
  });

  it("downloads the artifact and creates the release from notes.md", () => {
    expect(release).toMatch(/actions\/download-artifact@v(?:[4-9]|\d{2})/);
    for (const s of [
      'gh release create "v$VERSION"',
      '--target "$GITHUB_SHA"',
      "--notes-file",
      '--title "v$VERSION"',
      '--repo "$GITHUB_REPOSITORY"',
    ]) {
      expect(release).toContain(s);
    }
    expect(release).not.toContain("--generate-notes");
    expect(release).toContain("VERSION: ${{ needs.build.outputs.version }}");
  });
});

describe("release workflow: store", () => {
  it("has id-token only, after release, unless skipped", () => {
    expect(permissionsOf(store)).toEqual({
      contents: "read",
      "id-token": "write",
    });
    expect(store).toMatch(/^ {4}if: .*inputs\.store/m);
    expect(store).toMatch(/^ {4}if: .*!inputs\.dry_run/m);
    expect(store).toMatch(/needs: (?:release|\[.*release.*\])/);
  });

  it("does not run the wxt toolchain while holding tokens", () => {
    expect(store).not.toContain("wxt submit");
  });

  it("installs dependencies without scripts", () => {
    expect(store).toContain("run: npm ci --ignore-scripts\n");
    expect(store).not.toMatch(/run: npm ci\n/);
  });

  it("signs in keylessly and submits a staged publish", () => {
    for (const s of [
      "google-github-actions/auth@9f7340860df7cdfaba9f643d21e26ff0024a5e77 # v3.1.0",
      "workload_identity_provider: ${{ vars.GCP_WIF_PROVIDER }}",
      "service_account: ${{ vars.GCP_SERVICE_ACCOUNT }}",
      "token_format: access_token",
      "access_token_scopes: https://www.googleapis.com/auth/chromewebstore",
      "create_credentials_file: false",
      "npx publish-extension --chrome-zip",
      "CHROME_API_VERSION: v2",
      "CHROME_PUBLISH_TYPE: STAGED_PUBLISH",
      "CHROME_EXTENSION_ID: ${{ vars.CWS_EXTENSION_ID }}",
      "CHROME_PUBLISHER_ID: ${{ vars.CWS_PUBLISHER_ID }}",
      "CHROME_SERVICE_ACCOUNT_ACCESS_TOKEN: ${{ steps.auth.outputs.access_token }}",
    ]) {
      expect(store).toContain(s);
    }
  });
});

describe("release workflow: bump-pr", () => {
  it("writes via API only, after release, runs no npm", () => {
    expect(permissionsOf(bump)).toEqual({
      contents: "write",
      "pull-requests": "write",
      actions: "write",
    });
    expect(bump).toMatch(/^ {4}if: .*!inputs\.dry_run/m);
    expect(bump).toMatch(/needs: (?:release|\[.*release.*\])/);
    expect(bump).not.toMatch(/\bnpm\b|\bnpx\b|setup-node|download-artifact/);
  });

  it("bumps main with jq and opens a signed PR, then dispatches ci", () => {
    expect(bump).toMatch(
      /actions\/checkout@v\d+\n\s+with:\n(?:\s+(?:ref: main|persist-credentials: false)\n){2}/,
    );
    for (const s of [
      'run: .github/scripts/bump-version.sh "$VERSION"\n',
      "package.json",
      "package-lock.json",
      "peter-evans/create-pull-request@197560e40247a4a511e4a792e6dbcfbcabd37b03 # v8.1.4",
      "sign-commits: true",
      "branch: release/v",
      'title: "chore(release): v',
      'commit-message: "chore(release): v',
      "delete-branch: true",
      'gh workflow run ci.yml --repo "$GITHUB_REPOSITORY" --ref "release/v$VERSION"',
      "steps.cpr.outputs.pull-request-head-sha != ''",
    ]) {
      expect(bump).toContain(s);
    }
    expect(bump).not.toMatch(/\bjq\b/);
  });
});

describe("workflow actions policy", () => {
  it("pins every non-actions/ action by 40-hex SHA with a version comment", () => {
    const uses = text
      .split("\n")
      .map((l) => l.match(/^\s+(?:- )?uses: (\S+)(.*)$/))
      .filter((m): m is RegExpMatchArray => m !== null);
    expect(uses.length).toBeGreaterThan(0);
    const external = uses.filter((m) => !(m[1] ?? "").startsWith("actions/"));
    expect(external.map((m) => (m[1] ?? "").split("@")[0])).toEqual([
      "google-github-actions/auth",
      "peter-evans/create-pull-request",
    ]);
    for (const m of external) {
      expect(m[1]).toMatch(/@[0-9a-f]{40}$/);
      expect(m[2]).toMatch(/^ # v\d+\.\d+\.\d+$/);
    }
  });
});

describe("workflow permissions across files", () => {
  it("only release and bump-pr write; id-token only in store", () => {
    const writers = jobNames(text).filter((n) =>
      /(?:contents|pull-requests|actions): write/.test(job(text, n)),
    );
    expect(writers).toEqual(["release", "bump-pr"]);
    const idTokens = jobNames(text).filter((n) =>
      /id-token: write/.test(job(text, n)),
    );
    expect(idTokens).toEqual(["store"]);
    expect(wf("ci.yml")).not.toMatch(/write/);
    expect(wf("pages.yml")).not.toMatch(/contents: write/);
  });
});
