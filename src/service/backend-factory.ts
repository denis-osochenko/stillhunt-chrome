import { TrackerError } from "@/errors";
import {
  type BackendConfig,
  type BackendProvider,
  type BackendType,
} from "@/backends/types";
import { readBackendConfig } from "./backend-config";
import type { BackendFactory, BackendHandle } from "./types";

/**
 * The backend factory. Picks a provider by config type and keeps one handle
 * per stored config so the backend's metadata cache and view-only memory live
 * as long as the config.
 */
export function createBackendFactory(deps: {
  providers: readonly BackendProvider[];
}): BackendFactory {
  const byType = new Map(deps.providers.map((p) => [p.type, p] as const));
  const provider = (type: BackendType): BackendProvider => {
    const p = byType.get(type);
    if (p === undefined)
      throw new TrackerError("NotConfigured", "Could not open the tracker.");
    return p;
  };
  const build = (config: BackendConfig, readOnly: boolean): BackendHandle => {
    const p = provider(config.type);
    return {
      backend: p.build(config, { readOnly }),
      kind: p.type,
      config,
      source: { id: config.id, name: config.name ?? "" },
    };
  };
  let cached: { key: string; handle: BackendHandle } | undefined;
  return {
    async current(opts) {
      const readOnly = opts?.readOnly === true;
      const config = await readBackendConfig();
      if (config === null) return null;
      const key = JSON.stringify({ config, readOnly });
      if (cached?.key === key) return cached.handle;
      let handle: BackendHandle;
      try {
        handle = build(config, readOnly);
      } catch (e) {
        if (e instanceof TrackerError && e.code === "NotConfigured")
          return null; // incomplete stored config, or a type nobody serves
        throw e;
      }
      cached = { key, handle };
      return handle;
    },
    forConfig: (config, opts) => build(config, opts?.readOnly === true),
    async create(type, opts) {
      return provider(type).create(opts);
    },
    async moveToFolder(config, folderId) {
      const p = provider(config.type);
      if (p.moveToFolder === undefined)
        throw new TrackerError("BadRequest", "This backend has no folders.");
      if (!config.id)
        throw new TrackerError("NotConfigured", "Could not open the tracker.");
      await p.moveToFolder(config.id, folderId);
    },
    async inspect(type, id) {
      return provider(type).inspect(id);
    },
    // add-page HLD §4.2: access check for the add-page preview step.
    async canEdit(config) {
      const p = provider(config.type);
      return p.canEdit === undefined ? true : p.canEdit(config.id);
    },
    // PRD §6: forgetting is a no-op for a backend that keeps its storage.
    async forget(config) {
      const p = provider(config.type);
      if (!config.id)
        throw new TrackerError("NotConfigured", "Could not open the tracker.");
      if (p.forget === undefined) return;
      await p.forget(config.id);
    },
    // PRD §7.3: a config without an id points at no storage on this computer.
    async hasFile(config) {
      const p = provider(config.type);
      if (!config.id) return false;
      if (p.hasFile === undefined) return true;
      return p.hasFile(config.id);
    },
    invalidate() {
      cached = undefined;
    },
  };
}
