import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";

const root = path.resolve(__dirname, "..", "..");
const dir = path.join(root, ".github", "workflows");

export interface Step {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}

export interface Job {
  needs: string[];
  if?: string;
  permissions?: Record<string, string>;
  steps: Step[];
  raw: Record<string, unknown>;
}

export interface Workflow {
  name: string;
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
}

// `needs` is always a list: a bare string becomes one element, absent is [].
function toJob(raw: Record<string, unknown>): Job {
  const needs = raw.needs;
  return {
    needs: needs == null ? [] : Array.isArray(needs) ? [...needs] : [needs],
    if: raw.if as string | undefined,
    permissions: raw.permissions as Record<string, string> | undefined,
    steps: (raw.steps as Step[] | undefined) ?? [],
    raw,
  };
}

export function workflow(file: string): Workflow {
  const doc = parse(fs.readFileSync(path.join(dir, file), "utf8")) as Record<
    string,
    unknown
  >;
  const jobs: Record<string, Job> = {};
  for (const [name, job] of Object.entries(
    (doc.jobs ?? {}) as Record<string, Record<string, unknown>>,
  )) {
    jobs[name] = toJob(job);
  }
  return {
    name: doc.name as string,
    on: (doc.on ?? {}) as Record<string, unknown>,
    permissions: doc.permissions as Record<string, string> | undefined,
    jobs,
  };
}

export function workflowFiles(): string[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .sort();
}

export function stepIndex(job: Job, match: (s: Step) => boolean): number {
  const i = job.steps.findIndex(match);
  if (i < 0) throw new Error("no step matches");
  return i;
}
