import { describe, expect, it } from "vitest";
import {
  decodeDoc,
  encodeDoc,
  fakeCodec,
  memoryFile,
} from "@@/test/fakes/excel-file";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { ExcelBackend } from "./backend";

const ACME = STANDARD_COLUMNS.map((c) =>
  c === "Company"
    ? "Acme"
    : c === "Title"
      ? "Eng"
      : c === "Status"
        ? "Applied"
        : "",
);

/** A tracker file whose Settings tab has the given rows (none of them the tracker id unless given). */
const fileWith = (settings: string[][]) =>
  encodeDoc({
    tables: {
      main: [[...STANDARD_COLUMNS], ACME],
      statuses: [
        ["Label", "Category"],
        ["Applied", "In progress"],
      ],
      settings,
      categories: [
        ["Name", "Colour", "Meaning"],
        ["In progress", "", ""],
      ],
    },
    rules: [],
  });

const PLAIN = fileWith([
  ["Key", "Value"],
  ["Status mode", "Single"],
]);

const idRows = (bytes: Uint8Array) =>
  decodeDoc(bytes).tables.settings.filter((r) => r[0] === "Tracker id");

describe("ExcelBackend and the tracker id (excel PRD §7.3)", () => {
  it("ensureSchema with a tracker id adds its Settings row, and a second ensureSchema writes nothing", async () => {
    const file = memoryFile(PLAIN);
    const backend = new ExcelBackend(file, {
      codec: fakeCodec(),
      trackerId: "T1",
    });
    await backend.ensureSchema();
    expect(idRows(file.bytes)).toEqual([["Tracker id", "T1"]]);
    const writes = file.writes;
    await backend.ensureSchema();
    expect(file.writes).toBe(writes);
    expect(idRows(file.bytes)).toEqual([["Tracker id", "T1"]]);
  });

  it("the id row is the only row added to the Settings tab", async () => {
    const file = memoryFile(PLAIN);
    const before = decodeDoc(PLAIN).tables.settings;
    await new ExcelBackend(file, {
      codec: fakeCodec(),
      trackerId: "T1",
    }).ensureSchema();
    const after = decodeDoc(file.bytes).tables.settings;
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length)).toEqual([["Tracker id", "T1"]]);
  });

  it("ensureSchema keeps a file's own id and writes nothing for it", async () => {
    const file = memoryFile(
      fileWith([
        ["Key", "Value"],
        ["Tracker id", "T1"],
      ]),
    );
    const writes = file.writes;
    await new ExcelBackend(file, {
      codec: fakeCodec(),
      trackerId: "T1",
    }).ensureSchema();
    expect(file.writes).toBe(writes);
  });

  it("ensureSchema refuses a file with another tracker id, and writes nothing", async () => {
    const bytes = fileWith([
      ["Key", "Value"],
      ["Tracker id", "Y"],
    ]);
    const file = memoryFile(bytes);
    await expect(
      new ExcelBackend(file, {
        codec: fakeCodec(),
        trackerId: "Z",
      }).ensureSchema(),
    ).rejects.toMatchObject({ code: "SchemaInvalid" });
    expect(file.bytes).toEqual(bytes);
  });

  it("a backend without a tracker id leaves the Settings tab alone", async () => {
    const file = memoryFile(PLAIN);
    await new ExcelBackend(file, { codec: fakeCodec() }).ensureSchema();
    expect(idRows(file.bytes)).toEqual([]);
  });

  it("reads do not assign the id: only the open's tidy does", async () => {
    const file = memoryFile(PLAIN);
    await new ExcelBackend(file, {
      codec: fakeCodec(),
      trackerId: "T1",
    }).load();
    expect(idRows(file.bytes)).toEqual([]);
  });
});
