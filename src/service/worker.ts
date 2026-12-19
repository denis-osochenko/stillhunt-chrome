import { TrackerError } from "@/errors";
import { readSnapshot } from "./contract/snapshot";
import { createHealthWriter } from "./contract/site-health";
import { toPageSnapshot } from "./contract/page-snapshot";
import { RPC_CALLERS, registerRpc } from "./contract/tracker-rpc";
import { VALIDATORS } from "./validate";
import type { SiteGrants } from "@/platform/site-grants";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { SiteAccess } from "./site-access";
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
  /** Opt-in job sites; without it the site RPCs refuse. */
  siteAccess?: SiteAccess;
  /** Grant events (browser.permissions), registered at start. */
  grants?: Pick<SiteGrants, "onAdded" | "onRemoved">;
  /** Subscribes to snapshot writes; returns an unsubscribe. */
  onSnapshot?: (cb: (s: TrackerSnapshot) => void) => () => void;
}

/** Least gap between two forced page loads from a job-site page. */
export const CONTENT_FORCE_MIN_MS = 5_000;

const noSites = (): never => {
  throw new TrackerError("BadRequest", "Not available");
};

/** Background wiring: RPC handlers delegate to the service; retry on start and when back online. */
export function startWorker({
  service,
  invalidate,
  openOptions,
  onOnline,
  ready,
  now = Date.now,
  siteAccess,
  grants,
  onSnapshot,
}: WorkerDeps): void {
  let lastContentForce: number | undefined;
  const reportHealth = createHealthWriter(now);
  // Listeners are added now (MV3: first tick); handlers wait for storage setup.
  const afterReady = (what: string, fn: (a: SiteAccess) => Promise<void>) => {
    if (!siteAccess) return;
    const run = async (): Promise<void> => {
      await ready?.();
      await fn(siteAccess);
    };
    run().catch((e: unknown) => console.warn(`Site access ${what} failed`, e));
  };
  grants?.onAdded((o) => afterReady("grant", (a) => a.onGranted(o)));
  grants?.onRemoved((o) => afterReady("revoke", (a) => a.onRevoked(o)));
  onSnapshot?.((s) => afterReady("snapshot", (a) => a.onSnapshot(s)));
  afterReady("sync", (a) => a.sync());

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
      "page.load": async ({ force }, { caller }) => {
        let maxAge = force ? 0 : 30_000;
        if (force && caller === "content") {
          const t = now();
          if (
            lastContentForce !== undefined &&
            t - lastContentForce < CONTENT_FORCE_MIN_MS
          ) {
            const stored = await readSnapshot();
            if (stored) return toPageSnapshot(stored);
            maxAge = 30_000;
          } else lastContentForce = t;
        }
        return toPageSnapshot(await reload(maxAge));
      },
      "site.choose": ({ siteId, on }) =>
        siteAccess ? siteAccess.choose(siteId, on) : noSites(),
      "site.dismiss": async ({ siteId }) => {
        if (!siteAccess) return noSites();
        await siteAccess.dismiss(siteId);
      },
      "site.health": ({ siteId, state }) =>
        reportHealth(siteId, state).then(() => undefined),
      "tracker.inspect": (params) => service.inspect(params),
      "tracker.disconnect": async () => {
        const snapshot = await service.disconnect();
        try {
          await siteAccess?.disconnect();
        } catch (e) {
          console.warn("Site access disconnect failed", e);
        }
        return snapshot;
      },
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
