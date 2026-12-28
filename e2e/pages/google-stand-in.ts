import path from "node:path";
import type { Worker } from "@playwright/test";
import type { Cell } from "../../src/tracker/parse";

interface Call {
  method: string;
  path: string;
}

let bundle: Promise<string> | undefined;

/** The entry and the Sheets fake as one script that defines `GoogleStandIn` in the scope it runs in. */
function bundled(): Promise<string> {
  bundle ??= (async () => {
    const { build } = await import("vite");
    const out = await build({
      configFile: false,
      logLevel: "silent",
      resolve: { alias: { "@": path.resolve("src") } },
      build: {
        write: false,
        minify: false,
        lib: {
          entry: path.resolve("e2e/pages/google-stand-in.entry.ts"),
          formats: ["iife"],
          name: "GoogleStandIn",
        },
      },
    });
    const first = Array.isArray(out) ? out[0] : out;
    if (first === undefined || !("output" in first))
      throw new Error("The stand-in did not bundle");
    return first.output[0].code;
  })();
  return bundle;
}

/**
 * A stand-in for Google in the extension's service worker: a test cannot sign in. The Sheets and
 * Drive calls the extension makes are answered by the unit tests' in-memory fake; nothing leaves the machine.
 */
export class GoogleStandIn {
  constructor(private readonly worker: Worker) {}

  /** Puts the stand-in in place; `details` are the cells of a My details tab, absent for a sheet without one. Returns the spreadsheet's id. */
  async install(details?: Cell[][]): Promise<string> {
    const code = await bundled();
    // Evaluated as the script itself: the worker's content security policy forbids eval inside it.
    return this.worker.evaluate(
      `${code}\nGoogleStandIn.install(${JSON.stringify(details)});`,
    );
  }

  /** The cells of the My details tab as the sheet stores them; null when the sheet has no such tab. */
  async details(): Promise<Cell[][] | null> {
    return this.worker.evaluate(
      () =>
        (
          globalThis as unknown as {
            googleStandIn: { tables(): { details?: Cell[][] } };
          }
        ).googleStandIn.tables().details ?? null,
    );
  }

  /** The requests that changed the spreadsheet, oldest first. */
  async writes(): Promise<Call[]> {
    return this.worker.evaluate(() =>
      (
        globalThis as unknown as { googleStandIn: { calls: Call[] } }
      ).googleStandIn.calls
        .filter((c) => c.method !== "GET")
        .map((c) => ({ method: c.method, path: c.path })),
    );
  }
}
