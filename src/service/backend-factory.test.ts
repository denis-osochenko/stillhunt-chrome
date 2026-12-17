import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { SheetsBackend } from "../backends/google-sheets/backend";
import { SheetsClient } from "../backends/google-sheets/client";
import { createFakeSheetsApi } from "../../test/fakes/fake-sheets-api";
import { STANDARD_COLUMNS } from "../tracker/columns";
import { writeBackendConfig } from "./backend-config";
import { createBackendFactory } from "./backend-factory";

function setup(main: string[][] = []) {
  const api = createFakeSheetsApi({ main });
  const client = new SheetsClient({
    token: async () => "t",
    dropToken: async () => {},
    fetch: api.fetch,
  });
  return { api, factory: createBackendFactory({ client }) };
}

describe("createBackendFactory", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("inspect previews a file through the Sheets client", async () => {
    const { factory } = setup();
    await expect(factory.inspect("fake-sheet-0")).resolves.toMatchObject({
      tab: "Tracker",
      isTracker: false,
    });
  });

  it("forConfig builds a SheetsBackend handle", () => {
    const h = setup().factory.forConfig({
      type: "google-sheets",
      sheetId: "abc",
      sheetName: "Jobs",
    });
    expect(h.backend).toBeInstanceOf(SheetsBackend);
    expect(h.kind).toBe("google-sheets");
    expect(h.source).toEqual({ id: "abc", name: "Jobs" });
  });

  it("forConfig throws NotConfigured without a sheet id", () => {
    expect(() => setup().factory.forConfig({ type: "google-sheets" })).toThrow(
      expect.objectContaining({ code: "NotConfigured" }) as Error,
    );
  });

  it("current is null without a stored config or with an incomplete one", async () => {
    const { factory } = setup();
    expect(await factory.current()).toBeNull();
    await writeBackendConfig({ type: "google-sheets" });
    expect(await factory.current()).toBeNull();
  });

  it("current reuses one backend per config and rebuilds on change", async () => {
    const { factory } = setup();
    await writeBackendConfig({ type: "google-sheets", sheetId: "a" });
    const a1 = await factory.current();
    expect((await factory.current())?.backend).toBe(a1?.backend);
    await writeBackendConfig({ type: "google-sheets", sheetId: "b" });
    expect((await factory.current())?.backend).not.toBe(a1?.backend);
  });

  it("invalidate makes the next current rebuild the backend for the same config", async () => {
    const { factory } = setup();
    await writeBackendConfig({ type: "google-sheets", sheetId: "a" });
    const a1 = await factory.current();
    factory.invalidate();
    const a2 = await factory.current();
    expect(a2?.backend).not.toBe(a1?.backend);
    expect((await factory.current())?.backend).toBe(a2?.backend);
  });

  it("create makes a spreadsheet and returns its config", async () => {
    const { api, factory } = setup();
    const config = await factory.create({
      title: "My jobs",
      statusMode: "single",
    });
    expect(config).toEqual({
      type: "google-sheets",
      sheetId: expect.any(String) as string,
      sheetName: "My jobs",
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
    const factory = createBackendFactory({ client });
    await factory.moveToFolder({ type: "google-sheets", sheetId: "s1" }, "f1");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^PATCH .*\/s1\?.*addParents=f1/);
    await expect(
      factory.moveToFolder({ type: "google-sheets" }, "f1"),
    ).rejects.toMatchObject({ code: "NotConfigured" });
  });

  it("canEdit reads the Drive capability", async () => {
    const { api, factory } = setup();
    expect(await factory.canEdit(api.spreadsheetId)).toBe(true);
    api.setCanEdit(api.spreadsheetId, false);
    expect(await factory.canEdit(api.spreadsheetId)).toBe(false);
  });

  it("current({ readOnly }) is a separate handle that does not format on load", async () => {
    const { api, factory } = setup([[...STANDARD_COLUMNS]]);
    await writeBackendConfig({
      type: "google-sheets",
      sheetId: api.spreadsheetId,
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
      { type: "google-sheets", sheetId: api.spreadsheetId },
      { readOnly: true },
    );
    await h.backend.load();
    expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
});
