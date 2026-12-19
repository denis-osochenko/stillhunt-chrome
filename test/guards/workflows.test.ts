import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { job, jobNames, permissionsBlock, wf } from "../helpers/workflow-text";

const root = path.resolve(__dirname, "../..");

const read = () =>
  fs.readFileSync(path.join(root, ".github", "workflows", "pages.yml"), "utf8");

// Text of a job in pages.yml: from `  <name>:` to the next 2-space key.
function jobText(text: string, name: string): string {
  const m = text.match(new RegExp(`^  ${name}:\\n((?:(?: {4,}.*)?\\n)*)`, "m"));
  expect(m, `job ${name} exists`).not.toBeNull();
  return m?.[1] ?? "";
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

  it("ci is dispatchable so the bump PR runs it", () => {
    const on = wf("ci.yml").match(/^on:\n((?: {2}.*\n)*)/m)?.[1] ?? "";
    expect(on).toContain("pull_request:");
    expect(on).toContain("push:");
    expect(on).toContain("workflow_dispatch:");
  });

  it("checks lints workflows and scripts through one script, after the format check", () => {
    const checks = job(wf("ci.yml"), "checks");
    expect(checks).not.toContain("docker://");
    expect(checks).toContain("run: .github/scripts/lint-workflows.sh\n");
    expect(checks).not.toMatch(/run: [|>]/);
    expect(checks.indexOf("lint-workflows.sh")).toBeGreaterThan(
      checks.indexOf("run: npm run format:check"),
    );
  });

  it("lint-workflows.sh pins actionlint by checksum, then runs it and shellcheck", () => {
    const sh = fs.readFileSync(
      path.join(root, ".github", "scripts", "lint-workflows.sh"),
      "utf8",
    );
    expect(sh).toContain(
      "releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz",
    );
    expect(sh).toMatch(/echo "[0-9a-f]{64} {2}\S*actionlint\.tar\.gz" \|/);
    expect(sh).not.toContain("docker://");
    const at = (s: string) => sh.indexOf(s);
    expect(at("sha256sum -c")).toBeGreaterThan(0);
    expect(at("sha256sum -c")).toBeLessThan(at('actionlint" -color'));
    expect(at('actionlint" -color')).toBeLessThan(
      at("shellcheck .github/scripts/*.sh"),
    );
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
    expect(e2e).toContain("run: npm run build:e2e");
    expect(e2e).toContain("WXT_PICKER_URL: https://picker.invalid/");
    expect(e2e).toContain("npx playwright install --with-deps chromium");
    expect(e2e).toContain("run: npm run e2e");
    expect(e2e).toMatch(/if: failure\(\)/);
    expect(e2e).toContain("path: playwright-report");
  });
});
