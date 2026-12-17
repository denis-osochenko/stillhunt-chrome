import { describe, expect, it } from "vitest";
import { createFakeSheetsApi } from "../../../test/fakes/fake-sheets-api";
import { canEdit } from "./access";
import { SheetsClient } from "./client";

function setup() {
  const api = createFakeSheetsApi({ main: [] });
  const client = new SheetsClient({
    token: async () => "tok",
    dropToken: async () => {},
    fetch: api.fetch,
    sleep: async () => {},
    random: () => 0,
  });
  return { api, client };
}

describe("canEdit", () => {
  it("is true for an editable file (default)", async () => {
    const { api, client } = setup();
    expect(await canEdit(client, api.spreadsheetId)).toBe(true);
  });

  it("is false for a view-only file", async () => {
    const { api, client } = setup();
    api.setCanEdit(api.spreadsheetId, false);
    expect(await canEdit(client, api.spreadsheetId)).toBe(false);
  });

  it("is false when the capability is missing", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const client = new SheetsClient({
      token: async () => "tok",
      dropToken: async () => {},
      fetch: async () => new Response("{}", { status: 200 }),
    });
    expect(await canEdit(client, api.spreadsheetId)).toBe(false);
  });

  it("fails with NotFound for an unknown file", async () => {
    const { client } = setup();
    await expect(canEdit(client, "nope")).rejects.toMatchObject({
      code: "NotFound",
    });
  });

  it("honours an injected failNext failure, then recovers", async () => {
    const { api, client } = setup();
    api.failNext(403);
    await expect(canEdit(client, api.spreadsheetId)).rejects.toMatchObject({
      code: "Forbidden",
    });
    expect(await canEdit(client, api.spreadsheetId)).toBe(true);
  });

  it("honours an injected failOn failure on the Drive file path", async () => {
    const { api, client } = setup();
    api.failOn(`drive/v3/files/${api.spreadsheetId}`, 404);
    await expect(canEdit(client, api.spreadsheetId)).rejects.toMatchObject({
      code: "NotFound",
    });
    expect(await canEdit(client, api.spreadsheetId)).toBe(true);
  });
});
