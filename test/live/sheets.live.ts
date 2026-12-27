import { afterAll, describe, expect, it } from "vitest";
import { SheetsBackend } from "@/backends/google-sheets/backend";
import { SheetsClient } from "@/backends/google-sheets/client";
import { createSheetsTracker } from "@/backends/google-sheets/provision";
import { argSeparator, isOurFormula } from "@/tracker/formulas";
import { ruleSpecs } from "@/tracker/colors";
import { SEED_DETAIL_NAMES } from "@/tracker/details";

// Opt-in: runs the extension's own Sheets code against the real API to check
// what the fake API only assumes (locale separators above all). Needs a
// `drive.file` access token in SH_LIVE_TOKEN; see test/live/README.md.
const TOKEN = process.env.SH_LIVE_TOKEN ?? "";
const LOCALES = ["en_US", "de_DE", "uk_UA", "pt_BR", "de_CH"] as const;
const NON_ASCII_LABELS = ["Співбесіда", "Größe"];

/** The argument separator a formula uses outside string literals, "none" when it has no arguments. */
function separatorStyle(formula: string): string {
  const bare = formula.replace(/"(?:[^"]|"")*"/g, '""');
  const semi = bare.includes(";");
  const comma = bare.includes(",");
  return semi && comma ? "mixed" : semi ? ";" : comma ? "," : "none";
}

interface LiveFormats {
  properties?: { locale?: string };
  sheets?: Array<{
    properties?: { title?: string };
    conditionalFormats?: Array<{
      booleanRule?: {
        condition?: {
          type?: string;
          values?: Array<{ userEnteredValue?: string }>;
        };
      };
    }>;
  }>;
}

const SKIP_NOTE =
  "SH_LIVE_TOKEN is not set: live Sheets tests skipped (see test/live/README.md)";

describe.skipIf(TOKEN === "")("live Google Sheets", () => {
  let spreadsheetId = "";
  let backend: SheetsBackend | undefined;
  // Records the new spreadsheet's id from the create response, so afterAll can
  // delete it even when createSheetsTracker throws after the sheet exists.
  const recordingFetch: typeof fetch = async (input, init) => {
    const res = await fetch(input, init);
    const url = typeof input === "string" ? input : input.toString();
    if (init?.method === "POST" && /\/v4\/spreadsheets$/.test(url) && res.ok) {
      const body = (await res.clone().json()) as { spreadsheetId?: string };
      if (body.spreadsheetId) spreadsheetId = body.spreadsheetId;
    }
    return res;
  };
  const client = new SheetsClient({
    token: () => Promise.resolve(TOKEN),
    dropToken: () => Promise.resolve(),
    fetch: recordingFetch,
  });
  /** Later steps need the tracker from the first one: fail with a clear message. */
  const tracker = (): SheetsBackend => {
    if (backend === undefined)
      throw new Error(
        'Step "creates a tracker" did not complete; nothing to test.',
      );
    return backend;
  };
  const sheetPath = () => `spreadsheets/${encodeURIComponent(spreadsheetId)}`;
  const batch = (requests: object[]) =>
    client.post(`${sheetPath()}:batchUpdate`, { requests });

  afterAll(async () => {
    if (spreadsheetId === "") return;
    // Drive, not Sheets: only drive.file files this token created can go.
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${TOKEN}` } },
    );
    if (!res.ok && res.status !== 404)
      console.warn(
        `Could not delete live test spreadsheet ${spreadsheetId}: HTTP ${res.status}. Delete it by hand.`,
      );
  });

  it("creates a tracker", async () => {
    const created = await createSheetsTracker(client, {
      title: `stillhunt live test ${new Date().toISOString()}`,
      statusMode: "single",
    });
    spreadsheetId = created.spreadsheetId;
    expect(spreadsheetId).not.toBe("");
    console.info(`live test spreadsheet: ${spreadsheetId}`);
    backend = new SheetsBackend(client, spreadsheetId, {
      formatOnLoad: false,
      sortOnLoad: true,
    });
  });

  it("formats and loads", async () => {
    await tracker().ensureFormatting();
    const loaded = await tracker().load();
    expect(loaded.rows).toEqual([]);
    expect(loaded.schema.labels.length).toBeGreaterThan(0);
  });

  it("inserts three rows and sorts by status category", async () => {
    for (const company of ["Alpha", "Beta", "Gamma"])
      await tracker().insertRow({
        company,
        title: "Engineer",
        status: "Saved",
      });
    let loaded = await tracker().load();
    expect(loaded.rows.map((r) => r.company).sort()).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
    ]);
    const alpha = loaded.rows.find((r) => r.company === "Alpha");
    if (alpha === undefined) throw new Error("Alpha row missing");
    await tracker().setStatus(alpha.ref, "Rejected", ["Saved"]);
    loaded = await tracker().load();
    // Closed sorts below Saved.
    expect(loaded.rows).toHaveLength(3);
    expect(loaded.rows[2]?.company).toBe("Alpha");
    expect(loaded.rows[2]?.status).toEqual(["Saved", "Rejected"]);
  });

  for (const locale of LOCALES) {
    it(`formats on locale ${locale}`, async () => {
      await batch([
        {
          updateSpreadsheetProperties: {
            properties: { locale },
            fields: "locale",
          },
        },
      ]);
      await tracker().ensureFormatting();
      const loaded = await tracker().load();
      const specs = ruleSpecs(loaded.schema.labels, loaded.schema.categories);
      const fmt = await client.get<LiveFormats>(sheetPath(), {
        fields:
          "properties(locale),sheets(properties(sheetId,title),conditionalFormats)",
      });
      expect(fmt.properties?.locale).toBe(locale);
      const main = (fmt.sheets ?? []).find(
        (sh) => sh.properties?.title === "Tracker",
      );
      const formulas = (main?.conditionalFormats ?? [])
        .map((r) =>
          r.booleanRule?.condition?.type === "CUSTOM_FORMULA"
            ? (r.booleanRule.condition.values?.[0]?.userEnteredValue ?? "")
            : "",
        )
        .filter(isOurFormula);
      // Exactly the current rule set: leftovers of an earlier locale step
      // would show up as extra or mixed-separator rules.
      expect(formulas).toHaveLength(specs.length);
      const sep = argSeparator(locale);
      const styles = new Set(formulas.map(separatorStyle));
      // The API may echo formulas in the sheet's locale or canonically; either
      // way every rule must agree (no rule left over from another locale).
      expect([...styles].every((x) => x === sep || x === ",")).toBe(true);
      expect(styles.size).toBeLessThanOrEqual(1);
      expect((await tracker().load()).rows).toHaveLength(3);
    });
  }

  it("accepts labels with non-ASCII letters", async () => {
    await tracker().addLabels([
      { label: NON_ASCII_LABELS[0] ?? "", category: "In progress" },
      { label: NON_ASCII_LABELS[1] ?? "", category: "Closed" },
    ]);
    await tracker().ensureFormatting();
    const loaded = await tracker().load();
    const labels = loaded.schema.labels.map((l) => l.label);
    for (const label of NON_ASCII_LABELS) expect(labels).toContain(label);
    expect(loaded.unknownLabels).toEqual([]);
  });

  it("keeps My details as the text typed, and Undo brings a removed row back with its extra column", async () => {
    // A new tracker has the tab with its predefined names.
    let loaded = await tracker().load();
    expect(loaded.details?.map((d) => d.name)).toEqual([...SEED_DETAIL_NAMES]);
    // Each of these would turn into a number, a date or a formula if typed by hand.
    const values = ["=1+1", "+48 600 000 000", "007", "2026-12-25"];
    for (const [i, text] of values.entries())
      await tracker().changeDetails({
        kind: "set",
        name: SEED_DETAIL_NAMES[i] ?? "",
        field: "value",
        text,
      });
    loaded = await tracker().load();
    expect(loaded.details?.slice(0, 4).map((d) => d.value)).toEqual(values);

    const meta = await client.get<{
      sheets?: Array<{ properties: { sheetId: number; title: string } }>;
    }>(sheetPath(), { fields: "sheets(properties(sheetId,title))" });
    const tab = (meta.sheets ?? []).find(
      (s) => s.properties.title === "My details",
    );
    if (tab === undefined) throw new Error("My details tab missing");
    // The user's own third column, beside Email (row 3).
    await batch([
      {
        updateCells: {
          start: {
            sheetId: tab.properties.sheetId,
            rowIndex: 2,
            columnIndex: 2,
          },
          rows: [{ values: [{ userEnteredValue: { stringValue: "mine" } }] }],
          fields: "userEnteredValue",
        },
      },
    ]);
    const removed = await tracker().changeDetails({
      kind: "remove",
      name: "Email",
      undoId: "live",
    });
    if (removed === null) throw new Error("Nothing was removed");
    loaded = await tracker().load();
    expect(loaded.details?.map((d) => d.name)).not.toContain("Email");
    await tracker().changeDetails({ kind: "restore", row: removed });
    loaded = await tracker().load();
    expect(loaded.details?.[1]).toEqual({ name: "Email", value: values[1] });
    const row = await client.get<{
      valueRanges?: Array<{ values?: string[][] }>;
    }>(`${sheetPath()}/values:batchGet`, {
      ranges: ["'My details'"],
      valueRenderOption: "UNFORMATTED_VALUE",
      dateTimeRenderOption: "SERIAL_NUMBER",
    });
    expect(row.valueRanges?.[0]?.values?.[2]).toEqual([
      "Email",
      values[1],
      "mine",
    ]);
  });

  it("recovers after a side tab is deleted and re-created", async () => {
    const meta = await client.get<{
      sheets?: Array<{ properties: { sheetId: number; title: string } }>;
    }>(sheetPath(), { fields: "sheets(properties(sheetId,title))" });
    const statuses = (meta.sheets ?? []).find(
      (s) => s.properties.title === "Statuses",
    );
    if (statuses === undefined) throw new Error("Statuses tab missing");
    // Same backend instance: its cached metadata is now stale.
    await batch([{ deleteSheet: { sheetId: statuses.properties.sheetId } }]);
    await tracker().ensureSchema();
    await tracker().ensureFormatting();
    const loaded = await tracker().load();
    expect(loaded.rows).toHaveLength(3);
    expect(loaded.schema.labels.length).toBeGreaterThan(0);
    const after = await client.get<{
      sheets?: Array<{ properties: { title: string } }>;
    }>(sheetPath(), { fields: "sheets(properties(title))" });
    expect((after.sheets ?? []).map((s) => s.properties.title)).toContain(
      "Statuses",
    );
  });
});

describe.runIf(TOKEN === "")("live Google Sheets (skipped)", () => {
  it.skip(SKIP_NOTE, () => undefined);
});
