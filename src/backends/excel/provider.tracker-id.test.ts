import { describe, expect, it } from "vitest";
import {
  decodeDoc,
  encodeDoc,
  fakeCodec,
  fakeFileHandle,
} from "@@/test/fakes/excel-file";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { excelProvider, type FileHandleStore } from "./provider";

/** An in-memory stand-in for the browser's handle store. */
function handleStore(
  initial: Record<string, FileSystemFileHandle>,
): FileHandleStore {
  const map = new Map(Object.entries(initial));
  return {
    async load(id) {
      return map.get(id) ?? null;
    },
    async delete(id) {
      map.delete(id);
    },
  };
}

const PLAIN = encodeDoc({
  tables: {
    main: [[...STANDARD_COLUMNS]],
    statuses: [
      ["Label", "Category"],
      ["Applied", "In progress"],
    ],
    settings: [
      ["Key", "Value"],
      ["Status mode", "Single"],
    ],
    categories: [
      ["Name", "Colour", "Meaning"],
      ["In progress", "", ""],
    ],
  },
  rules: [],
});

const idRows = (bytes: Uint8Array) =>
  decodeDoc(bytes).tables.settings.filter((r) => r[0] === "Tracker id");

describe("excelProvider and the tracker id (excel PRD §7.3)", () => {
  it("provision writes the tracker id into the Settings tab of the new file", async () => {
    const file = fakeFileHandle({ name: "New.xlsx", bytes: new Uint8Array() });
    const provider = excelProvider({
      handles: handleStore({ T1: file }),
      codec: fakeCodec(),
    });
    await provider.provision?.(
      { type: "excel", id: "T1", name: "New.xlsx" },
      { statusMode: "single" },
    );
    expect(idRows(file.bytes)).toEqual([["Tracker id", "T1"]]);
  });

  it("inspect returns the file's tracker id", async () => {
    const withId = encodeDoc({
      ...decodeDoc(PLAIN),
      tables: {
        ...decodeDoc(PLAIN).tables,
        settings: [
          ["Key", "Value"],
          ["Status mode", "Single"],
          ["Tracker id", "Y"],
        ],
      },
    });
    const provider = excelProvider({
      handles: handleStore({
        A: fakeFileHandle({ name: "A.xlsx", bytes: withId }),
        B: fakeFileHandle({ name: "B.xlsx", bytes: PLAIN }),
      }),
      codec: fakeCodec(),
    });
    expect((await provider.inspect("A")).trackerId).toBe("Y");
    expect((await provider.inspect("B")).trackerId).toBeUndefined();
  });
});
