import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  createFakeIndexedDb,
  type FakeIndexedDb,
} from "@@/test/fakes/fake-indexeddb";
import {
  decodeDoc,
  encodeDoc,
  fakeCodec,
  fakeFileHandle,
  type FakeFileHandle,
} from "@@/test/fakes/excel-file";
import { excelProvider } from "@/backends/excel/provider";
import { SheetsClient } from "@/backends/google-sheets/client";
import { googleSheetsProvider } from "@/backends/google-sheets/provider";
import { deleteHandle, loadHandle, saveHandle } from "@/platform/file-handles";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { readBackendConfig } from "./backend-config";
import { createBackendFactory } from "./backend-factory";
import { TrackerService } from "./tracker-service";

/** A row laid out by header name, in the standard column order. */
const rowOf = (values: Record<string, string>): string[] =>
  STANDARD_COLUMNS.map((c) => values[c] ?? "");

const ACME = rowOf({
  Company: "Acme",
  Title: "Eng",
  Status: "Applied",
  "Added on": "2026-03-01",
  "Updated on": "2026-03-01",
});

/** A tracker file with no tracker id in its Settings tab. */
const PLAIN_SETTINGS = [
  ["Key", "Value"],
  ["Status mode", "Single"],
];
const tracker = (settings: string[][]) =>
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
const PLAIN = tracker(PLAIN_SETTINGS);
const WITH_ID = tracker([...PLAIN_SETTINGS, ["Tracker id", "Y"]]);

/** The Settings rows of a file's bytes. */
const settingsOf = (bytes: Uint8Array) => decodeDoc(bytes).tables.settings;

/** One computer of the profile: its own Chrome storage, its own IndexedDB (the handles) and its own service. */
interface Computer {
  local: Record<string, unknown>;
  sync: Record<string, unknown>;
  idb: FakeIndexedDb;
  service: TrackerService;
}

function newComputer(): Computer {
  const google = new SheetsClient({
    token: vi.fn(async () => "token"),
    dropToken: async () => {},
    fetch: vi.fn(async () => {
      throw new Error("Google was called");
    }) as unknown as typeof globalThis.fetch,
  });
  const backends = createBackendFactory({
    providers: [
      googleSheetsProvider(google),
      excelProvider({
        handles: { load: loadHandle, delete: deleteHandle },
        codec: fakeCodec(),
      }),
    ],
  });
  return {
    local: {},
    sync: {},
    idb: createFakeIndexedDb(),
    service: new TrackerService({ backends, now: () => 1000 }),
  };
}

/**
 * Runs `fn` as this computer: its Chrome storage and its IndexedDB are the ones
 * the extension reads and writes while `fn` runs; its storage is kept after.
 */
async function on<T>(c: Computer, fn: () => Promise<T>): Promise<T> {
  fakeBrowser.reset();
  await fakeBrowser.storage.local.set(c.local);
  await fakeBrowser.storage.sync.set(c.sync);
  (globalThis as { indexedDB?: unknown }).indexedDB = c.idb;
  try {
    return await fn();
  } finally {
    c.local = await fakeBrowser.storage.local.get();
    c.sync = await fakeBrowser.storage.sync.get();
  }
}

/** The same file as another computer's handle: it reads and writes the same bytes. */
function sameFile(file: FakeFileHandle): FileSystemFileHandle {
  return {
    name: file.name,
    queryPermission: (d: FileSystemHandlePermissionDescriptor) =>
      file.queryPermission(d),
    requestPermission: (d: FileSystemHandlePermissionDescriptor) =>
      file.requestPermission(d),
    getFile: () => file.getFile(),
    createWritable: () => file.createWritable(),
  } as unknown as FileSystemFileHandle;
}

/**
 * The set-up page's steps for a file the user picked (excel PRD §4.4): the handle
 * is kept under a temporary id until the file's tracker id is known, then under
 * that id, and the tracker is opened by that id. Runs inside `on`.
 */
async function openAsPage(
  service: TrackerService,
  file: FileSystemFileHandle,
  name: string,
): Promise<string> {
  const temp = crypto.randomUUID();
  await saveHandle(temp, file);
  const preview = await service.inspectExcel({ fileId: temp });
  const id = preview.trackerId ?? temp;
  if (id !== temp) {
    await saveHandle(id, file);
    await deleteHandle(temp);
  }
  await service.open({ type: "excel", fileId: id, name });
  return id;
}

describe("the Excel tracker id (excel PRD §7.3)", () => {
  let restore: () => void;

  beforeEach(() => {
    const g = globalThis as { indexedDB?: unknown };
    const before = g.indexedDB;
    restore = () => {
      g.indexedDB = before;
    };
    fakeBrowser.reset();
  });
  afterEach(() => {
    restore();
    vi.restoreAllMocks();
  });

  it("the same file opened on a second computer: both hold a handle under the same id, and the first still reads it", async () => {
    const file = fakeFileHandle({ name: "Jobs.xlsx", bytes: PLAIN });
    const one = newComputer();
    const two = newComputer();

    const id = await on(one, () => openAsPage(one.service, file, "Jobs.xlsx"));
    const written = file.bytes;
    const again = await on(two, () =>
      openAsPage(two.service, sameFile(file), "Jobs.xlsx"),
    );

    expect(again).toBe(id);
    expect(file.bytes).toEqual(written); // the second open changes nothing in the file
    expect(await on(one, () => loadHandle(id))).not.toBeNull();
    expect(await on(two, () => loadHandle(id))).not.toBeNull();
    expect(await on(two, () => readBackendConfig())).toMatchObject({
      type: "excel",
      id,
    });
    const first = await on(one, () => one.service.load());
    expect(first).toMatchObject({
      backend: "excel",
      source: { id },
      stale: false,
      readOnly: false,
    });
    expect(first.rows.map((r) => r.company)).toEqual(["Acme"]);
  });

  it("a new tracker file gets its tracker id in its Settings tab, and is connected under it", async () => {
    const file = fakeFileHandle({ name: "New.xlsx", bytes: new Uint8Array() });
    const c = newComputer();
    const snap = await on(c, async () => {
      await saveHandle("T9", file);
      return c.service.createExcel({
        fileId: "T9",
        name: "New.xlsx",
        statusMode: "single",
      });
    });
    expect(snap).toMatchObject({ backend: "excel", source: { id: "T9" } });
    expect(settingsOf(file.bytes)).toContainEqual(["Tracker id", "T9"]);
  });

  it("an existing file without an id gets one at its first open, and keeps it at the next", async () => {
    const file = fakeFileHandle({ name: "Jobs.xlsx", bytes: PLAIN });
    const c = newComputer();
    await on(c, async () => {
      await saveHandle("K", file);
      await c.service.open({ type: "excel", fileId: "K", name: "Jobs.xlsx" });
    });
    const once = file.bytes;
    expect(settingsOf(file.bytes).filter((r) => r[0] === "Tracker id")).toEqual(
      [["Tracker id", "K"]],
    );

    await on(c, () =>
      c.service.open({ type: "excel", fileId: "K", name: "Jobs.xlsx" }),
    );
    expect(file.bytes).toEqual(once);
  });

  it("an open under another id than the file's is refused, and the stored tracker is kept", async () => {
    const file = fakeFileHandle({ name: "Jobs.xlsx", bytes: WITH_ID });
    const c = newComputer();
    await on(c, async () => {
      await saveHandle("Z", file);
      await expect(
        c.service.open({ type: "excel", fileId: "Z", name: "Jobs.xlsx" }),
      ).rejects.toMatchObject({ code: "SchemaInvalid" });
    });
    expect(await on(c, () => readBackendConfig())).toBeNull();
    expect(file.bytes).toEqual(WITH_ID);
  });

  it("the preview returns the file's tracker id, and none for a file without one", async () => {
    const c = newComputer();
    const withId = fakeFileHandle({ name: "A.xlsx", bytes: WITH_ID });
    const plain = fakeFileHandle({ name: "B.xlsx", bytes: PLAIN });
    await on(c, async () => {
      await saveHandle("A", withId);
      await saveHandle("B", plain);
      expect((await c.service.inspectExcel({ fileId: "A" })).trackerId).toBe(
        "Y",
      );
      expect(
        (await c.service.inspectExcel({ fileId: "B" })).trackerId,
      ).toBeUndefined();
    });
  });
});
