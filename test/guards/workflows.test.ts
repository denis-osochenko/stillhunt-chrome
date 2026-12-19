import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");

const read = () =>
  fs.readFileSync(path.join(root, ".github", "workflows", "pages.yml"), "utf8");

// Text of a job in pages.yml: from `  <name>:` to the next 2-space key.
function jobText(text: string, name: string): string {
  const m = text.match(new RegExp(`^  ${name}:\\n((?:(?: {4,}.*)?\\n)*)`, "m"));
  expect(m, `job ${name} exists`).not.toBeNull();
  return m?.[1] ?? "";
}

// The top-level `permissions:` block runs from its key to the next
// top-level key (unindented line) or end of file.
function permissionsBlock(text: string): string {
  const match = text.match(/^permissions:\n((?:[ \t]+.*\n?)*)/m);
  expect(match, "top-level permissions block exists").not.toBeNull();
  return match?.[1] ?? "";
}

describe("pages workflow", () => {
  it("pages.yml builds the picker with the origins variable", () => {
    const text = read();
    const step = text.match(/- run: npm run picker:build\n((?:[ \t]+.*\n?)*)/);
    expect(step, "picker:build step exists").not.toBeNull();
    expect(step?.[1]).toMatch(
      /env:\n[ \t]+PICKER_ALLOWED_ORIGINS: \$\{\{ vars\.PICKER_ALLOWED_ORIGINS \}\}/,
    );
  });

  it("builds the site before assembling, and redeploys when the shared styles change", () => {
    const text = read();
    expect(text).toMatch(/- run: npm run site:build\n/);
    expect(text.indexOf("npm run site:build")).toBeLessThan(
      text.indexOf("mkdir -p _site"),
    );
    expect(text).toContain('"src/ui/styles/**"');
  });

  it("copies the picker under /picker/", () => {
    const text = read();
    const assemble = text.match(
      /run: (mkdir -p _site && cp -R site\/dist\/\. _site\/ && mkdir -p _site\/picker && cp -R picker\/dist\/\. _site\/picker\/)/,
    );
    expect(
      assemble,
      "assemble step copies site/dist and picker/dist into _site/",
    ).not.toBeNull();
  });

  it("grants nothing at workflow level; build reads contents, only deploy writes pages and id-token", () => {
    const text = read();
    expect(text).toMatch(/^permissions: \{\}$/m);
    const build = jobText(text, "build");
    expect(build).toMatch(/permissions:\n\s+contents: read\n/);
    expect(build).not.toMatch(/write/);
    expect(build).toMatch(
      /actions\/checkout@\S+\n\s+with:\n\s+persist-credentials: false/,
    );
    const deploy = jobText(text, "deploy");
    const perms = deploy.match(/permissions:\n((?:\s{6}\S.*\n)+)/)?.[1] ?? "";
    expect(
      Object.fromEntries(
        perms
          .split("\n")
          .filter(Boolean)
          .map((l) => l.trim().split(/:\s*/)),
      ),
    ).toEqual({ pages: "write", "id-token": "write" });
    expect(deploy).not.toMatch(/\bnpm\b|actions\/checkout/);
  });
});

const wf = (name: string) =>
  fs.readFileSync(path.join(root, ".github", "workflows", name), "utf8");

// Text of a top-level job: from `  <name>:` to the next 2-space key.
function job(text: string, name: string): string {
  const match = text.match(
    new RegExp(`^  ${name}:\\n((?:(?: {4,}.*)?\\n)*)`, "m"),
  );
  expect(match, `job ${name} exists`).not.toBeNull();
  return match?.[1] ?? "";
}

describe("ci workflow", () => {
  it("ci grants read-only contents", () => {
    const ci = wf("ci.yml");
    const entries = permissionsBlock(ci)
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    expect(entries).toEqual(["contents: read"]);
    expect(ci).toMatch(
      /^concurrency:\n {2}group: .*github\.ref.*\n {2}cancel-in-progress: true/m,
    );
  });

  it("ci audits production dependencies", () => {
    expect(wf("ci.yml")).toContain(
      "run: npm audit --omit=dev --audit-level=high",
    );
  });

  it("ci has the jobs checks, unit, ci (gate) and e2e", () => {
    expect(jobNames(wf("ci.yml"))).toEqual(["checks", "unit", "ci", "e2e"]);
  });

  it("checks runs the static checks and no build or tests", () => {
    const checks = job(wf("ci.yml"), "checks");
    for (const cmd of [
      "npm ci",
      "npm audit --omit=dev --audit-level=high",
      "npm run typecheck",
      "npm run lint",
      "npm run format:check",
    ]) {
      expect(checks).toContain(`run: ${cmd}\n`);
    }
    expect(checks).not.toMatch(/coverage|npm run build|npm test/);
  });

  it("unit builds, then runs coverage, perf and the bundle check, then uploads the build", () => {
    const unit = job(wf("ci.yml"), "unit");
    const at = (s: string) => unit.indexOf(s);
    expect(unit).toContain("WXT_PICKER_URL: https://picker.invalid/");
    expect(unit).not.toMatch(/run: npm test\b/);
    const order = [
      "run: npm ci",
      "run: npm run build",
      "run: npm run coverage",
      "run: npm run perf",
      "run: npm run check:bundle",
      "actions/upload-artifact@",
    ].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(unit).toContain("name: extension");
    expect(unit).toContain("path: .output/chrome-mv3");
    expect(unit).not.toMatch(/npm audit|typecheck|lint/);
  });

  it("ci is a fail-closed gate over checks and unit", () => {
    const gate = job(wf("ci.yml"), "ci");
    expect(gate).toMatch(/needs: \[checks, unit\]/);
    expect(gate).toMatch(/^ {4}if: always\(\)$/m);
    expect(gate).not.toMatch(/actions\/checkout|setup-node|npm /);
    expect(gate).toContain("CHECKS: ${{ needs.checks.result }}");
    expect(gate).toContain("UNIT: ${{ needs.unit.result }}");
    expect(gate).toMatch(/"\$CHECKS" = success/);
    expect(gate).toMatch(/"\$UNIT" = success/);
    expect(gate).toMatch(/exit 1/);
    // results reach the script through env, never inline
    expect(gate.match(/run:[\s\S]*?(?=\n {8}env:)/)?.[0]).not.toContain("${{");
  });

  it("e2e builds and runs the Playwright suite", () => {
    const e2e = job(wf("ci.yml"), "e2e");
    expect(e2e).toContain("npm run build");
    expect(e2e).toContain("WXT_PICKER_URL: https://picker.invalid/");
    expect(e2e).toContain("npx playwright install --with-deps chromium");
    expect(e2e).toContain("run: npm run e2e");
    expect(e2e).toMatch(/if: failure\(\)/);
    expect(e2e).toContain("path: playwright-report");
  });
});

function jobNames(text: string): string[] {
  const rest = text.slice(text.indexOf("\njobs:"));
  return (rest.match(/^ {2}[a-z][\w-]*:$/gm) ?? []).map((n) =>
    n.trim().replace(":", ""),
  );
}

describe("release workflow", () => {
  const release = () => wf("release.yml");

  it("release builds with npm run zip and checks the tag against the version", () => {
    const text = release();
    expect(text).toMatch(/tags:\n\s+- "v\*\.\*\.\*"/);
    expect(text).toMatch(/GITHUB_REF_NAME/);
    expect(text).toMatch(/package\.json/);
    expect(text).toContain("npm run zip");
    expect(text).toContain("npm run coverage");
    expect(text).toContain("npm run check:bundle");
    const zip = text.match(/- run: npm run zip\n((?:[ \t]+.*\n?)*)/);
    expect(zip, "zip step has env").not.toBeNull();
    for (const k of [
      "WXT_GOOGLE_CLIENT_ID",
      "WXT_PICKER_API_KEY",
      "WXT_PICKER_APP_ID",
    ]) {
      expect(zip?.[1]).toContain(`${k}: \${{ secrets.${k} }}`);
    }
    expect(zip?.[1]).toContain("WXT_PICKER_URL: ${{ vars.WXT_PICKER_URL }}");
    expect(text).toContain("--generate-notes");
    expect(text).not.toMatch(/chrome-web-store|chromewebstore/i);
  });

  it("never interpolates secrets inside run scripts", () => {
    const lines = release().split("\n");
    lines.forEach((line, i) => {
      if (/secrets\./.test(line)) {
        expect(line, `line ${i + 1} is an env mapping`).toMatch(
          /^\s+WXT_[A-Z_]+: \$\{\{ secrets\.WXT_[A-Z_]+ \}\}$/,
        );
      }
    });
  });

  it("only the release job can write", () => {
    const rel = release();
    expect(permissionsBlock(rel).trim()).toBe("contents: read");
    const writers = jobNames(rel).filter((n) =>
      /contents: write/.test(job(rel, n)),
    );
    expect(writers).toEqual(["release"]);
    expect(job(rel, "release")).toContain("gh release create");
    expect(job(rel, "build")).toMatch(/contents: read/);
    // No other workflow file grants contents: write.
    expect(wf("ci.yml")).not.toMatch(/write/);
    expect(wf("pages.yml")).not.toMatch(/contents: write/);
  });

  it("the job that writes never runs npm", () => {
    const body = job(release(), "release");
    expect(body).not.toMatch(/\bnpm\b|\bnpx\b|actions\/checkout|setup-node/);
    expect(body).toMatch(/actions\/download-artifact@v\d+/);
    expect(body).toContain('--repo "$GITHUB_REPOSITORY"');
    expect(body).toContain("--verify-tag");
    expect(body).toContain("--generate-notes");
    expect(job(release(), "build")).toMatch(/actions\/upload-artifact@v\d+/);
    // Both must be on the v4+ artifact format; their majors may differ (upload v7 pairs with download v8).
    const major = (text: string, name: string) =>
      new RegExp(`actions/${name}@v(\\d+)`).exec(text)?.[1];
    for (const [text, name] of [
      [job(release(), "build"), "upload-artifact"],
      [body, "download-artifact"],
    ] as const) {
      expect(Number(major(text, name))).toBeGreaterThanOrEqual(4);
    }
  });

  it("uploads the zip from the hidden .output/ folder", () => {
    // upload-artifact skips hidden files and folders unless told otherwise; WXT writes the zip to .output/.
    const upload = /actions\/upload-artifact@v\d+\n((?:\s{8,}.*\n?)*)/.exec(
      job(release(), "build"),
    )?.[1];
    expect(upload).toMatch(/path: \.output\/\*-chrome\.zip/);
    expect(upload).toMatch(/include-hidden-files: true/);
  });

  it("release builds without persisted credentials or a shared npm cache", () => {
    const text = release();
    expect(text).toMatch(
      /actions\/checkout@v\d+\n\s+with:\n\s+persist-credentials: false/,
    );
    expect(text).not.toMatch(/cache:/);
    const ci = wf("ci.yml");
    const checkouts = ci.match(/actions\/checkout@v\d+/g) ?? [];
    const safe =
      ci.match(
        /actions\/checkout@v\d+\n\s+with:\n\s+persist-credentials: false/g,
      ) ?? [];
    expect(safe).toHaveLength(checkouts.length);
  });
});
