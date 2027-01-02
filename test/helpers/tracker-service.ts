import { fakeBrowser } from "wxt/testing/fake-browser";
import { MemoryBackend } from "@/backends/memory";
import type { TrackerBackend } from "@/backends/types";
import { TrackerService } from "@/service/tracker-service";
import type { FailedWrite, TrackerSnapshot } from "@/service/contract/snapshot";
import { fixedFactory } from "./fixed-factory";

export function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

export const stored = async (): Promise<TrackerSnapshot | undefined> =>
  (await fakeBrowser.storage.local.get("sh:snapshot"))["sh:snapshot"] as
    TrackerSnapshot | undefined;

export const storedFailed = async (): Promise<FailedWrite[]> =>
  ((await fakeBrowser.storage.local.get("sh:failed"))["sh:failed"] ??
    []) as FailedWrite[];

export async function seeded(): Promise<MemoryBackend> {
  const b = new MemoryBackend(undefined, { today: () => "2026-11-19" });
  await b.ensureSchema();
  return b;
}

export function serviceFor(
  backend: TrackerBackend | null,
  now = () => 1000,
): TrackerService {
  return new TrackerService({
    backends: fixedFactory(
      backend
        ? {
            backend,
            kind: "google-sheets",
            config: { type: "google-sheets", id: "m1" },
            source: { name: "Mem", id: "m1" },
          }
        : null,
    ),
    now,
  });
}
