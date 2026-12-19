import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { createFakeSheetsApi } from "@@/test/fakes/sheets/api";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SheetsBackend } from "./backend";
import { SheetsClient } from "./client";
import { googleSheetsProvider } from "./provider";

function setup(main: string[][] = []) {
  const api = createFakeSheetsApi({ main });
  const client = new SheetsClient({
    token: async () => "t",
    dropToken: async () => {},
    fetch: api.fetch,
  });
  return { api, provider: googleSheetsProvider(client) };
}

describe("googleSheetsProvider", () => {
  beforeEach(() => fakeBrowser.reset());

  it("is the google-sheets type and builds a SheetsBackend", () => {
    const { provider } = setup();
    expect(provider.type).toBe("google-sheets");
    expect(provider.build({ type: "google-sheets", id: "a" })).toBeInstanceOf(
      SheetsBackend,
    );
  });

  it("build needs an id", () => {
    expect(() =>
      setup().provider.build({ type: "google-sheets", id: "" }),
    ).toThrow(expect.objectContaining({ code: "NotConfigured" }) as Error);
  });

  it("a read-only backend does not format on load", async () => {
    const { api, provider } = setup([[...STANDARD_COLUMNS]]);
    await provider
      .build(
        { type: "google-sheets", id: api.spreadsheetId },
        { readOnly: true },
      )
      .load();
    expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("create returns the new sheet's config", async () => {
    const { provider } = setup();
    expect(
      await provider.create({ title: "My jobs", statusMode: "single" }),
    ).toEqual({
      type: "google-sheets",
      id: expect.any(String) as string,
      name: "My jobs",
    });
  });

  it("inspect, canEdit and moveToFolder go through the client", async () => {
    const { api, provider } = setup();
    expect(await provider.inspect(api.spreadsheetId)).toMatchObject({
      tab: "Tracker",
    });
    expect(await provider.canEdit?.(api.spreadsheetId)).toBe(true);
    api.setCanEdit(api.spreadsheetId, false);
    expect(await provider.canEdit?.(api.spreadsheetId)).toBe(false);
  });

  it("moveToFolder PATCHes the file's parents", async () => {
    const calls: string[] = [];
    const client = new SheetsClient({
      token: async () => "t",
      dropToken: async () => {},
      fetch: (async (url: unknown, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${String(url)}`);
        return new Response("{}");
      }) as typeof fetch,
    });
    await googleSheetsProvider(client).moveToFolder?.("s1", "f1");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^PATCH .*\/s1\?.*addParents=f1/);
  });
});
