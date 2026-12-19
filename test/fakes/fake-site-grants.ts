/** In-memory SiteGrants: a granted origin set, registered scripts and a call log. */
import type { SiteGrants, SiteScript } from "@/platform/site-grants";

export interface FakeSiteGrants extends SiteGrants {
  granted: Set<string>;
  scripts: Map<string, SiteScript>;
  calls: { method: string; args: unknown[] }[];
  /** Adds the origins and fires the onAdded listeners. */
  grant(origins: readonly string[]): void;
  /** Drops the origins and fires the onRemoved listeners. */
  revoke(origins: readonly string[]): void;
}

export function createFakeSiteGrants(): FakeSiteGrants {
  const granted = new Set<string>();
  const scripts = new Map<string, SiteScript>();
  const calls: { method: string; args: unknown[] }[] = [];
  const added: ((o: string[]) => void)[] = [];
  const removed: ((o: string[]) => void)[] = [];
  const log = (method: string, ...args: unknown[]): void => {
    calls.push({ method, args });
  };
  const revoke = (origins: readonly string[]): void => {
    const gone = origins.filter((o) => granted.delete(o));
    if (gone.length > 0) for (const cb of removed) cb(gone);
  };
  return {
    granted,
    scripts,
    calls,
    grant(origins) {
      for (const o of origins) granted.add(o);
      for (const cb of added) cb([...origins]);
    },
    revoke,
    async contains(origins) {
      log("contains", origins);
      return origins.every((o) => granted.has(o));
    },
    async remove(origins) {
      log("remove", origins);
      revoke(origins);
    },
    async registered() {
      log("registered");
      return [...scripts.keys()];
    },
    async register(s) {
      log("register", s);
      scripts.set(s.id, s);
    },
    async unregister(id) {
      log("unregister", id);
      scripts.delete(id);
    },
    async injectOpenTabs(origins, js, css) {
      log("injectOpenTabs", origins, js, css);
    },
    onAdded(cb) {
      added.push(cb);
    },
    onRemoved(cb) {
      removed.push(cb);
    },
  };
}
