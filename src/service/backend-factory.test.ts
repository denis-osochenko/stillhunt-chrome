import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { SheetsBackend } from "@/backends/google-sheets/backend";
import { SheetsClient } from "@/backends/google-sheets/client";
import { createFakeSheetsApi } from "@@/test/fakes/sheets/api";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { writeBackendConfig } from "./backend-config";
import { googleSheetsProvider } from "@/backends/google-sheets/provider";
import type { BackendProvider, BackendType } from "@/backends/types";
import type { CreateParams } from "./contract/outcomes";
import { TrackerService } from "./tracker-service";
import { createBackendFactory } from "./backend-factory";

function setup(main: string[][] = []) {
  const api = createFakeSheetsApi({ main });
  const client = new SheetsClient({
    token: async () => "t",
    dropToken: async () => {},
    fetch: api.fetch,
  });
  return {
    api,
    factory: createBackendFactory({
      providers: [googleSheetsProvider(client)],
    }),
  };
}

describe("createBackendFactory", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("inspect previews a file through the Sheets client", async () => {
    const { factory } = setup();
    await expect(
      factory.inspect("google-sheets", "fake-sheet-0"),
    ).resolves.toMatchObject({
      tab: "Tracker",
      isTracker: false,
    });
  });

  it("forConfig builds a SheetsBackend handle", () => {
    const h = setup().factory.forConfig({
      type: "google-sheets",
      id: "abc",
      name: "Jobs",
    });
    expect(h.backend).toBeInstanceOf(SheetsBackend);
    expect(h.kind).toBe("google-sheets");
    expect(h.source).toEqual({ id: "abc", name: "Jobs" });
  });

  it("forConfig throws NotConfigured without a sheet id", () => {
    expect(() =>
      setup().factory.forConfig({ type: "google-sheets", id: "" }),
    ).toThrow(expect.objectContaining({ code: "NotConfigured" }) as Error);
  });

  it("current is null without a stored config or with an incomplete one", async () => {
    const { factory } = setup();
    expect(await factory.current()).toBeNull();
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets" },
    });
    expect(await factory.current()).toBeNull();
  });

  it("current reuses one backend per config and rebuilds on change", async () => {
    const { factory } = setup();
    await writeBackendConfig({ type: "google-sheets", id: "a" });
    const a1 = await factory.current();
    expect((await factory.current())?.backend).toBe(a1?.backend);
    await writeBackendConfig({ type: "google-sheets", id: "b" });
    expect((await factory.current())?.backend).not.toBe(a1?.backend);
  });

  it("invalidate makes the next current rebuild the backend for the same config", async () => {
    const { factory } = setup();
    await writeBackendConfig({ type: "google-sheets", id: "a" });
    const a1 = await factory.current();
    factory.invalidate();
    const a2 = await factory.current();
    expect(a2?.backend).not.toBe(a1?.backend);
    expect((await factory.current())?.backend).toBe(a2?.backend);
  });

  it("create makes a spreadsheet and returns its config", async () => {
    const { api, factory } = setup();
    const config = await factory.create("google-sheets", {
      title: "My jobs",
      statusMode: "single",
    });
    expect(config).toEqual({
      type: "google-sheets",
      id: expect.any(String) as string,
      name: "My jobs",
    });
    expect(
      api.calls.some((c) => c.method === "POST" && c.path === "spreadsheets"),
    ).toBe(true);
  });

  it("moveToFolder PATCHes the file's parents; needs a sheet id", async () => {
    const calls: string[] = [];
    const client = new SheetsClient({
      token: async () => "t",
      dropToken: async () => {},
      fetch: (async (url: unknown, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${String(url)}`);
        return new Response("{}");
      }) as typeof fetch,
    });
    const factory = createBackendFactory({
      providers: [googleSheetsProvider(client)],
    });
    await factory.moveToFolder({ type: "google-sheets", id: "s1" }, "f1");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^PATCH .*\/s1\?.*addParents=f1/);
    await expect(
      factory.moveToFolder({ type: "google-sheets", id: "" }, "f1"),
    ).rejects.toMatchObject({ code: "NotConfigured" });
  });

  it("canEdit reads the Drive capability", async () => {
    const { api, factory } = setup();
    expect(
      await factory.canEdit({ type: "google-sheets", id: api.spreadsheetId }),
    ).toBe(true);
    api.setCanEdit(api.spreadsheetId, false);
    expect(
      await factory.canEdit({ type: "google-sheets", id: api.spreadsheetId }),
    ).toBe(false);
  });

  it("current({ readOnly }) is a separate handle that does not format on load", async () => {
    const { api, factory } = setup([[...STANDARD_COLUMNS]]);
    await writeBackendConfig({
      type: "google-sheets",
      id: api.spreadsheetId,
    });
    const rw = await factory.current();
    const ro = await factory.current({ readOnly: true });
    expect(ro?.backend).not.toBe(rw?.backend);
    expect((await factory.current({ readOnly: true }))?.backend).toBe(
      ro?.backend,
    );
    const writes = () => api.calls.filter((c) => c.method === "POST").length;
    await ro?.backend.load();
    expect(writes()).toBe(0);
    await rw?.backend.load();
    expect(writes()).toBeGreaterThan(0);
  });

  it("forConfig({ readOnly }) does not format on load", async () => {
    const { api, factory } = setup([[...STANDARD_COLUMNS]]);
    const h = factory.forConfig(
      { type: "google-sheets", id: api.spreadsheetId },
      { readOnly: true },
    );
    await h.backend.load();
    expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  describe("providers", () => {
    function fakeProvider(type: string, extra: Partial<BackendProvider> = {}) {
      const built: unknown[] = [];
      const provider = {
        type,
        build: (config: unknown) => {
          const b = { tag: `${type}:${(config as { id: string }).id}` };
          built.push(b);
          return b;
        },
        create: async () => ({ type, id: "new" }),
        inspect: async () => ({ tab: type }),
        ...extra,
      } as unknown as BackendProvider;
      return { provider, built };
    }

    it("builds each config with its own provider and caches per config", async () => {
      const a = fakeProvider("google-sheets");
      const b = fakeProvider("other");
      const factory = createBackendFactory({
        providers: [a.provider, b.provider],
      });
      const ha = factory.forConfig({ type: "google-sheets", id: "1" });
      const hb = factory.forConfig({ type: "other" as never, id: "2" });
      expect(ha.backend).toEqual({ tag: "google-sheets:1" });
      expect(hb.backend).toEqual({ tag: "other:2" });
      expect(hb.kind).toBe("other");
      await writeBackendConfig({ type: "google-sheets", id: "1" });
      expect((await factory.current())?.backend).toBe(
        (await factory.current())?.backend,
      );
      expect(a.built).toHaveLength(2);
      expect(b.built).toHaveLength(1);
    });

    it("current is null when no provider serves the stored type", async () => {
      const factory = createBackendFactory({ providers: [] });
      await writeBackendConfig({ type: "google-sheets", id: "1" });
      expect(await factory.current()).toBeNull();
    });

    it("create and inspect reject for an unknown type", async () => {
      const factory = createBackendFactory({ providers: [] });
      await expect(
        factory.create("google-sheets", { title: "t", statusMode: "single" }),
      ).rejects.toMatchObject({ code: "NotConfigured" });
      await expect(factory.inspect("google-sheets", "x")).rejects.toMatchObject(
        {
          code: "NotConfigured",
        },
      );
    });

    it("canEdit is true for a provider without canEdit", async () => {
      const factory = createBackendFactory({
        providers: [fakeProvider("google-sheets").provider],
      });
      expect(await factory.canEdit({ type: "google-sheets", id: "1" })).toBe(
        true,
      );
    });

    it("moveToFolder is BadRequest without provider support; create reports folderMoveFailed", async () => {
      const factory = createBackendFactory({
        providers: [fakeProvider("google-sheets").provider],
      });
      await expect(
        factory.moveToFolder({ type: "google-sheets", id: "1" }, "f"),
      ).rejects.toMatchObject({ code: "BadRequest" });
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const service = new TrackerService({
        backends: factory,
        now: () => 1000,
      });
      const params: CreateParams = {
        type: "google-sheets",
        statusMode: "single",
        folderId: "f",
      };
      const res = await service.create(params);
      expect(res.folderMoveFailed).toBe(true);
    });

    it("imports nothing from the Sheets backend", () => {
      const src = readFileSync(
        new URL("./backend-factory.ts", import.meta.url),
        "utf8",
      );
      expect(src).not.toMatch(/google-sheets/);
    });
  });
});

describe("createBackendFactory providers", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A provider that records what it is told; the rest of the interface is unused here. */
  function recordingProvider(
    type: BackendType,
    log: Array<[BackendType, string | null]>,
    opts: { retainFails?: boolean } = {},
  ): BackendProvider {
    return {
      type,
      build: () => {
        throw new Error("unused");
      },
      create: async () => {
        throw new Error("unused");
      },
      inspect: async () => {
        throw new Error("unused");
      },
      retain: async (id: string | null) => {
        log.push([type, id]);
        if (opts.retainFails) throw new Error("storage gone");
      },
    };
  }

  it("retain keeps the connected id and clears the other providers", async () => {
    const log: Array<[BackendType, string | null]> = [];
    const factory = createBackendFactory({
      providers: [
        recordingProvider("google-sheets", log),
        recordingProvider("excel-file", log),
      ],
    });
    await factory.retain({ type: "excel-file", id: "F1" });
    expect(log).toEqual([
      ["google-sheets", null],
      ["excel-file", "F1"],
    ]);
    log.length = 0;
    await factory.retain(null);
    expect(log).toEqual([
      ["google-sheets", null],
      ["excel-file", null],
    ]);
  });

  it("retain logs a provider's rejection and never throws", async () => {
    const log: Array<[BackendType, string | null]> = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const factory = createBackendFactory({
      providers: [recordingProvider("excel-file", log, { retainFails: true })],
    });
    await expect(
      factory.retain({ type: "excel-file", id: "F1" }),
    ).resolves.toBeUndefined();
    expect(log).toEqual([["excel-file", "F1"]]);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("create passes the fileId to the provider", async () => {
    const seen: unknown[] = [];
    const provider = {
      type: "excel-file",
      build: () => {
        throw new Error("unused");
      },
      create: async (opts: unknown) => {
        seen.push(opts);
        return { type: "excel-file", id: "F1" };
      },
      inspect: async () => {
        throw new Error("unused");
      },
    } as unknown as BackendProvider;
    const factory = createBackendFactory({ providers: [provider] });
    await factory.create("excel-file", {
      title: "T",
      statusMode: "single",
      fileId: "F1",
    });
    expect(seen).toEqual([{ title: "T", statusMode: "single", fileId: "F1" }]);
  });
});
