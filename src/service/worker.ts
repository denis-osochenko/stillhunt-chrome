import { TrackerError } from "@/errors";
import { STORAGE_KEYS, writeKey } from "@/platform/storage";
import { toPageSnapshot } from "./contract/page-snapshot";
import { RPC_CALLERS, registerRpc } from "./contract/tracker-rpc";
import { VALIDATORS } from "./validate";
import type { TrackerService } from "./tracker-service";

export interface WorkerDeps {
  service: Pick<
    TrackerService,
    | "load"
    | "write"
    | "retry"
    | "create"
    | "open"
    | "discardPending"
    | "inspect"
    | "disconnect"
    | "reconnect"
    | "cancelPending"
    | "ackFailed"
  >;
  /** Drops the cached backend (account switch). */
  invalidate?: () => void;
  openOptions: () => Promise<void>;
  /** Subscribes to the `online` event. */
  onOnline: (cb: () => void) => void;
  /** Storage setup (idempotent, never throws); retries and loads await it, so a failed restriction is retried. */
  ready?: () => Promise<void>;
  /** Clock for the site health stamp; defaults to Date.now. */
  now?: () => number;
}

/** Background wiring: RPC handlers delegate to the service; retry on start and when back online. */
export function startWorker({
  service,
  invalidate,
  openOptions,
  onOnline,
  ready,
  now = Date.now,
}: WorkerDeps): void {
  const retryQuietly = (): void => {
    (ready ? ready().then(() => service.retry()) : service.retry()).catch(
      (e: unknown) => console.warn("Retry failed", e),
    );
  };
  const reload = async (maxAgeMs: number) => {
    await ready?.();
    await service.retry();
    return service.load({ maxAgeMs });
  };
  registerRpc(
    {
      "tracker.load": () => reload(30_000),
      "tracker.refresh": () => reload(0),
      "page.load": async ({ force }) =>
        toPageSnapshot(await reload(force ? 0 : 30_000)),
      // T9 wires site access
      "site.choose": () => {
        throw new TrackerError("BadRequest", "Not available");
      },
      // T9 wires site access
      "site.dismiss": () => {
        throw new TrackerError("BadRequest", "Not available");
      },
      "site.health": async ({ siteId, state }) => {
        await writeKey("local", STORAGE_KEYS.siteHealth, {
          siteId,
          state,
          at: now(),
        });
      },
      "tracker.inspect": (params) => service.inspect(params),
      "tracker.disconnect": () => service.disconnect(),
      "tracker.reconnect": () => service.reconnect(),
      "tracker.setSetting": ({ key, value }) =>
        service.write({ type: "setSetting", key, value }),
      "tracker.insertRow": (fields) =>
        service.write({ type: "insertRow", fields }),
      "tracker.setStatus": ({ ref, label, expected }) =>
        service.write({ type: "setStatus", ref, label, expected }),
      "tracker.updateCells": ({ ref, changes, expected }) =>
        service.write({ type: "updateCells", ref, changes, expected }),
      "tracker.undoStatus": ({ ref, undo, updatedOn, expected }) =>
        service.write({ type: "undoStatus", ref, undo, updatedOn, expected }),
      "tracker.cancelPending": (params) => service.cancelPending(params),
      "tracker.ackFailed": async (params) => {
        await service.ackFailed(params);
      },
      "tracker.setStatusMode": ({ mode }) =>
        service.write({ type: "setStatusMode", mode }),
      "tracker.addLabels": ({ defs }) =>
        service.write({ type: "addLabels", defs }),
      "tracker.create": (params) => service.create(params),
      "tracker.open": (params) => service.open(params),
      "tracker.discardPending": async () => {
        await service.discardPending();
      },
      "auth.changed": async () => {
        // A different account must not reuse a backend built for the old one.
        invalidate?.();
        await reload(0);
      },
      "ui.openOptions": async () => {
        await openOptions();
      },
    },
    { callers: RPC_CALLERS, validate: VALIDATORS },
  );
  retryQuietly();
  onOnline(retryQuietly);
}
