import { describe, expect, it } from "vitest";
import {
  stepIndex,
  workflow,
  workflowFiles,
  type Job,
  type Workflow,
} from "./workflow";

const jobOf = (w: Workflow, name: string): Job => {
  const job = w.jobs[name];
  if (!job) throw new Error(`missing job ${name}`);
  return job;
};

describe("workflow helper", () => {
  it("lists every workflow file", () => {
    expect(workflowFiles()).toEqual([
      "ci.yml",
      "pages.yml",
      "release.yml",
      "scheduled.yml",
    ]);
  });

  it("reads the name and the on block, keeping the on key", () => {
    const ci = workflow("ci.yml");
    expect(ci.name).toBe("CI");
    expect(Object.keys(ci.on).sort()).toEqual([
      "pull_request",
      "push",
      "workflow_dispatch",
    ]);
  });

  it("turns a string needs into a one-element list and keeps a list", () => {
    expect(jobOf(workflow("pages.yml"), "deploy").needs).toEqual(["build"]);
    expect(jobOf(workflow("ci.yml"), "ci").needs).toEqual(["checks", "unit"]);
  });

  it("reads an absent needs as an empty list", () => {
    expect(jobOf(workflow("ci.yml"), "checks").needs).toEqual([]);
    expect(jobOf(workflow("pages.yml"), "build").needs).toEqual([]);
  });

  it("keeps an empty permissions object and reads absent as undefined", () => {
    expect(workflow("pages.yml").permissions).toEqual({});
    expect(workflow("ci.yml").permissions).toEqual({ contents: "read" });
    expect(jobOf(workflow("ci.yml"), "checks").permissions).toBeUndefined();
  });

  it("keeps the job's raw parsed object", () => {
    const deploy = jobOf(workflow("pages.yml"), "deploy");
    expect(deploy.raw).toMatchObject({ needs: "build" });
    expect(deploy.raw.steps).toHaveLength(1);
  });

  it("stepIndex finds the matching step and throws when none matches", () => {
    const build = jobOf(workflow("pages.yml"), "build");
    expect(stepIndex(build, (s) => s.run === "npm run picker:build")).toBe(
      build.steps.findIndex((s) => s.run === "npm run picker:build"),
    );
    expect(() => stepIndex(build, () => false)).toThrow(Error);
  });
});
