import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import {
  stepIndex,
  workflow,
  type Job,
  type Workflow,
} from "../helpers/workflow";

const root = path.resolve(__dirname, "../..");

const jobOf = (w: Workflow, name: string): Job => {
  const job = w.jobs[name];
  if (!job) throw new Error(`missing job ${name}`);
  return job;
};

const pages = () => workflow("pages.yml");
const ci = () => workflow("ci.yml");
const buildJob = () => jobOf(pages(), "build");

describe("pages workflow", () => {
  it("pages.yml builds the picker with the origins variable", () => {
    const build = buildJob();
    const i = stepIndex(build, (s) => s.run === "npm run picker:build");
    expect(build.steps[i]?.env).toEqual({
      PICKER_ALLOWED_ORIGINS: "${{ vars.PICKER_ALLOWED_ORIGINS }}",
    });
  });

  it("builds the site before assembling, and redeploys when the shared styles change", () => {
    const build = buildJob();
    const site = stepIndex(build, (s) => s.run === "npm run site:build");
    const assemble = stepIndex(build, (s) =>
      (s.run ?? "").includes("mkdir -p _site"),
    );
    expect(site).toBeLessThan(assemble);
    const push = pages().on.push as { paths: string[] };
    expect(push.paths).toContain("src/ui/styles/**");
  });

  it("copies the picker under /picker/", () => {
    const build = buildJob();
    const assemble =
      build.steps[
        stepIndex(build, (s) => (s.run ?? "").includes("mkdir -p _site"))
      ];
    expect(assemble?.run).toContain(
      "mkdir -p _site && cp -R site/dist/. _site/ && mkdir -p _site/picker && cp -R picker/dist/. _site/picker/",
    );
  });

  it("grants nothing at workflow level; build reads contents, only deploy writes pages and id-token", () => {
    const w = pages();
    expect(w.permissions).toEqual({});
    const build = jobOf(w, "build");
    expect(build.permissions).toEqual({ contents: "read" });
    expect(Object.values(build.permissions ?? {})).not.toContain("write");
    const checkout = stepIndex(build, (s) =>
      (s.uses ?? "").startsWith("actions/checkout@"),
    );
    expect(build.steps[checkout]?.with).toEqual({
      "persist-credentials": false,
    });
    const deploy = jobOf(w, "deploy");
    expect(deploy.permissions).toEqual({ pages: "write", "id-token": "write" });
    for (const step of deploy.steps) {
      expect(step.uses ?? "").not.toMatch(/\bnpm\b|actions\/checkout/);
      expect(step.run ?? "").not.toMatch(/\bnpm\b|actions\/checkout/);
    }
  });
});

describe("ci workflow", () => {
  it("ci grants read-only contents", () => {
    const w = ci();
    expect(w.permissions).toEqual({ contents: "read" });
    // concurrency is workflow-level metadata the Workflow type does not carry.
    const raw = parse(
      fs.readFileSync(
        path.join(root, ".github", "workflows", "ci.yml"),
        "utf8",
      ),
    ) as { concurrency: { group: string; "cancel-in-progress": boolean } };
    expect(raw.concurrency.group).toContain("github.ref");
    expect(raw.concurrency["cancel-in-progress"]).toBe(true);
  });

  it("ci audits production dependencies", () => {
    const w = ci();
    const runs = Object.values(w.jobs).flatMap((j) =>
      j.steps.map((s) => s.run ?? ""),
    );
    expect(runs).toContain("npm audit --omit=dev --audit-level=high");
  });

  it("ci has the jobs checks, unit, ci (gate) and e2e", () => {
    expect(Object.keys(ci().jobs)).toEqual(["checks", "unit", "ci", "e2e"]);
  });

  it("ci is dispatchable so the bump PR runs it", () => {
    const on = ci().on;
    expect(on).toHaveProperty("pull_request");
    expect(on).toHaveProperty("push");
    expect(on).toHaveProperty("workflow_dispatch");
  });

  it("checks lints workflows and scripts through one script, after the format check", () => {
    const checks = jobOf(ci(), "checks");
    for (const step of checks.steps) {
      expect(step.uses ?? "").not.toContain("docker://");
      // One-line runs only: no inline multi-line scripts.
      expect(step.run ?? "").not.toContain("\n");
    }
    const lint = stepIndex(
      checks,
      (s) => s.run === ".github/scripts/lint-workflows.sh",
    );
    const fmt = stepIndex(checks, (s) => s.run === "npm run format:check");
    expect(lint).toBeGreaterThan(fmt);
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
    const runs = jobOf(ci(), "checks").steps.map((s) => s.run ?? "");
    for (const cmd of [
      "npm ci",
      "npm audit --omit=dev --audit-level=high",
      "npm run typecheck",
      "npm run lint",
      "npm run format:check",
    ]) {
      expect(runs).toContain(cmd);
    }
    for (const run of runs) {
      expect(run).not.toMatch(/coverage|npm run build|npm test/);
    }
  });

  it("unit builds, then runs coverage, perf and the bundle check, then uploads the build", () => {
    const unit = jobOf(ci(), "unit");
    const build = stepIndex(unit, (s) => s.run === "npm run build");
    expect(unit.steps[build]?.env).toEqual({
      WXT_PICKER_URL: "https://picker.invalid/",
    });
    for (const step of unit.steps) {
      expect(step.run ?? "").not.toMatch(/npm test\b/);
      expect(step.run ?? "").not.toMatch(/npm audit|typecheck|lint/);
    }
    const order = [
      stepIndex(unit, (s) => s.run === "npm ci"),
      build,
      stepIndex(unit, (s) => s.run === "npm run coverage"),
      stepIndex(unit, (s) => s.run === "npm run perf"),
      stepIndex(unit, (s) => s.run === "npm run check:bundle"),
      stepIndex(unit, (s) =>
        (s.uses ?? "").startsWith("actions/upload-artifact@"),
      ),
    ];
    expect(order).toEqual([...order].sort((x, y) => x - y));
    const upload = stepIndex(unit, (s) =>
      (s.uses ?? "").startsWith("actions/upload-artifact@"),
    );
    expect(unit.steps[upload]?.with).toEqual({
      name: "extension",
      path: ".output/chrome-mv3",
    });
  });

  it("ci is a fail-closed gate over checks and unit", () => {
    const gate = jobOf(ci(), "ci");
    expect(gate.needs).toEqual(["checks", "unit"]);
    expect(gate.if).toBe("always()");
    expect(gate.steps).toHaveLength(1);
    const [step] = gate.steps;
    expect(step?.uses ?? "").not.toMatch(/actions\/checkout|setup-node/);
    expect(step?.run ?? "").not.toContain("npm ");
    // results reach the script through env, never inline
    expect(step?.env).toEqual({
      CHECKS: "${{ needs.checks.result }}",
      UNIT: "${{ needs.unit.result }}",
    });
    expect(step?.run ?? "").not.toContain("${{");
    expect(step?.run ?? "").toContain('"$CHECKS" = success');
    expect(step?.run ?? "").toContain('"$UNIT" = success');
    expect(step?.run ?? "").toContain("exit 1");
  });

  it("e2e builds and runs the Playwright suite", () => {
    const e2e = jobOf(ci(), "e2e");
    const build = stepIndex(e2e, (s) => s.run === "npm run build:e2e");
    expect(e2e.steps[build]?.env).toEqual({
      WXT_PICKER_URL: "https://picker.invalid/",
    });
    const runs = e2e.steps.map((s) => s.run ?? "");
    expect(runs).toContain("npx playwright install --with-deps chromium");
    expect(runs).toContain("npm run e2e");
    const upload = e2e.steps.find((s) => s.if === "failure()");
    expect(upload).toBeDefined();
    expect(upload?.with).toEqual({
      name: "playwright-report",
      path: "playwright-report",
    });
  });
});

describe("scheduled workflow", () => {
  const scheduled = () => workflow("scheduled.yml");

  it("runs weekly on Monday 05:00 UTC and by dispatch, with read-only permissions", () => {
    const w = scheduled();
    expect(w.on).toHaveProperty("workflow_dispatch");
    expect(w.on.schedule).toEqual([{ cron: "0 5 * * 1" }]);
    expect(w.permissions).toEqual({ contents: "read" });
    for (const job of Object.values(w.jobs)) {
      expect(job.permissions).toBeUndefined();
      const checkout = stepIndex(job, (s) =>
        (s.uses ?? "").startsWith("actions/checkout@"),
      );
      expect(job.steps[checkout]?.with).toEqual({
        "persist-credentials": false,
      });
    }
  });

  it("every job has a 15 minute time limit", () => {
    for (const job of Object.values(scheduled().jobs))
      expect(job.raw["timeout-minutes"]).toBe(15);
  });

  it("shuffle runs the shuffled suite with no secret", () => {
    const shuffle = jobOf(scheduled(), "shuffle");
    expect(shuffle.steps.map((s) => s.run ?? "")).toContain(
      "npm run test:shuffle",
    );
    expect(JSON.stringify(shuffle.raw)).not.toContain("secrets.");
  });

  it("keeps secrets out of any step that runs npm", () => {
    for (const job of Object.values(scheduled().jobs)) {
      for (const step of job.steps) {
        if (/\bnpm\b/.test(step.run ?? ""))
          expect(JSON.stringify(step)).not.toContain("secrets.");
      }
    }
  });

  it("live mints a masked token, skips with a notice when the refresh token is empty, then runs test:live", () => {
    const live = jobOf(scheduled(), "live");
    const mint = stepIndex(live, (s) =>
      (s.run ?? "").includes("tools/live-token.ts"),
    );
    const step = live.steps[mint];
    expect(Object.keys(step?.env ?? {}).sort()).toEqual([
      "LIVE_GOOGLE_CLIENT_ID",
      "LIVE_GOOGLE_CLIENT_SECRET",
      "LIVE_GOOGLE_REFRESH_TOKEN",
    ]);
    const run = step?.run ?? "";
    expect(run).not.toContain("${{");
    expect(run).toContain("::notice::");
    expect(run.indexOf("::notice::")).toBeLessThan(
      run.indexOf("tools/live-token.ts"),
    );
    // the mask comes before the token is written anywhere else
    expect(run.indexOf("::add-mask::")).toBeGreaterThan(
      run.indexOf("tools/live-token.ts"),
    );
    expect(run.indexOf("::add-mask::")).toBeLessThan(
      run.indexOf("GITHUB_OUTPUT"),
    );
    const test = stepIndex(live, (s) => s.run === "npm run test:live");
    expect(test).toBeGreaterThan(mint);
    expect(live.steps[test]?.if).toBe("steps.mint.outputs.token != ''");
    expect(live.steps[test]?.env).toEqual({
      SH_LIVE_TOKEN: "${{ steps.mint.outputs.token }}",
    });
  });
});
