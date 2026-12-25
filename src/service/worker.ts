import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { STORAGE_KEYS, removeKey } from "@/platform/storage";
import { readSnapshot } from "./contract/snapshot";
import { createHealthWriter } from "./contract/site-health";
import { toPageSnapshot } from "./contract/page-snapshot";
import { RPC_CALLERS, registerRpc } from "./contract/tracker-rpc";
import type { RpcMap } from "./contract/tracker-rpc";
import type { RpcHandlers } from "@/platform/rpc";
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
    | "configChanged"
  >;
  /** Drops the cached backend (account switch). */
  invalidate?: () => void;
  openOptions: () => Promise<void>;
  openBoard: () => Promise<void>;
  /** Subscribes to the `online` event. */
  onOnline: (cb: () => void) => void;
  /** Storage setup (idempotent, never throws); resolves false while storage is not restricted: then every tracker call fails and the stored snapshot is dropped. */
  ready?: () => Promise<boolean>;
  /** Clock for the site health stamp; defaults to Date.now. */
  now?: () => number;
  /** Opt-in job sites; without it the site RPCs refuse. */
  siteAccess?: SiteAccess;
  /** Grant events (browser.permissions), registered at start. */
  grants?: Pick<SiteGrants, "onAdded" | "onRemoved">;
  /** Subscribes to snapshot writes; returns an unsubscribe. */
  onSnapshot?: (cb: (s: TrackerSnapshot) => void) => () => void;
  /** Subscribes to changes of the stored tracker config, also those Chrome syncs in. */
  onConfigChanged?: (cb: () => void) => void;
}

/** Least gap between two forced page loads from a job-site page. */
export const CONTENT_FORCE_MIN_MS = 5_000;

const UNPROTECTED = `${PRODUCT_NAME} could not protect its stored data. Restart Chrome and try again.`;

const noSites = (): never => {
  throw new TrackerError("BadRequest", "Not available");
};

/** Background wiring: RPC handlers delegate to the service; retry on start and when back online. */
export function startWorker({
  service,
  invalidate,
  openOptions,
  openBoard,
  onOnline,
  ready,
  now = Date.now,
  siteAccess,
  grants,
  onSnapshot,
  onConfigChanged,
}: WorkerDeps): void {
  let lastContentForce: number | undefined;
  const reportHealth = createHealthWriter(now);
  // Listeners are added now (MV3: first tick); handlers wait for storage setup.
  const afterReady = (what: string, fn: (a: SiteAccess) => Promise<void>) => {
    if (!siteAccess) return;
    const run = async (): Promise<void> => {
      if ((await ready?.()) === false) return;
      await fn(siteAccess);
    };
    run().catch((e: unknown) => console.warn(`Site access ${what} failed`, e));
  };
  grants?.onAdded((o) => afterReady("grant", (a) => a.onGranted(o)));
  grants?.onRemoved((o) => afterReady("revoke", (a) => a.onRevoked(o)));
  onSnapshot?.((s) => afterReady("snapshot", (a) => a.onSnapshot(s)));
  afterReady("sync", (a) => a.sync());

  const retryQuietly = (): void => {
    (ready
      ? ready().then((ok) => (ok ? service.retry() : dropSnapshot()))
      : service.retry()
    ).catch((e: unknown) => console.warn("Retry failed", e));
  };
  onConfigChanged?.(() => {
    (ready ? ready() : Promise.resolve(true))
      .then((ok) => (ok ? service.configChanged() : undefined))
      .catch((e: unknown) => console.warn("Could not follow the profile", e));
  });
  // While storage is unrestricted a content script could read the snapshot: drop it once, keep the queue.
  let dropped = false;
  const dropSnapshot = async (): Promise<void> => {
    if (dropped) return;
    dropped = true;
    await removeKey("local", STORAGE_KEYS.snapshot);
  };
  const gate = async (): Promise<void> => {
    if (!ready || (await ready())) return;
    await dropSnapshot();
    throw new TrackerError("Unknown", UNPROTECTED);
  };
  const reload = async (maxAgeMs: number) => {
    await service.retry();
    return service.load({ maxAgeMs });
  };
  type Write = Parameters<typeof service.write>[0];
  type WriteName = Exclude<Write["type"], "insertRow">;
  const forward =
    <N extends WriteName>(type: N) =>
    (params: Omit<Extract<Write, { type: N }>, "type">) =>
      service.write({ type, ...params } as unknown as Write);
  /** Methods that only forward their params to `service.write`. */
  const WRITE_METHODS = {
    "tracker.setStatus": forward("setStatus"),
    "tracker.updateCells": forward("updateCells"),
    "tracker.undoStatus": forward("undoStatus"),
    "tracker.setStatusMode": forward("setStatusMode"),
    "tracker.addLabels": forward("addLabels"),
    "tracker.setSetting": forward("setSetting"),
  } as const;
  const handlers: RpcHandlers<RpcMap> = {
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
          // A local file has no request limit to protect: it is read (Excel HLD §5).
          if (stored && stored.backend !== "excel")
            return toPageSnapshot(stored);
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
    "tracker.insertRow": (fields) =>
      service.write({ type: "insertRow", fields }),
    ...WRITE_METHODS,
    "tracker.cancelPending": (params) => service.cancelPending(params),
    "tracker.ackFailed": async (params) => {
      await service.ackFailed(params);
    },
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
    "ui.openBoard": async () => {
      await openBoard();
    },
  };
  const gated = Object.fromEntries(
    Object.entries(handlers).map(([name, fn]) => [
      name,
      name === "ui.openOptions" || name === "ui.openBoard"
        ? fn
        : async (params: unknown, ctx: unknown) => {
            await gate();
            return (fn as (p: unknown, c: unknown) => Promise<unknown>)(
              params,
              ctx,
            );
          },
    ]),
  ) as RpcHandlers<RpcMap>;
  registerRpc(gated, { callers: RPC_CALLERS, validate: VALIDATORS });
  retryQuietly();
  onOnline(retryQuietly);
}
