import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { excelFileProvider } from "@/backends/excel-file/provider";
import { newWorkbook } from "@/backends/excel-file/template";
import { readBackendConfig } from "@/service/backend-config";
import { createBackendFactory } from "@/service/backend-factory";
import { chromeStores, type ServiceStores } from "@/service/stores";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { OpenParams } from "@/service/contract/outcomes";
import { TrackerService } from "@/service/tracker-service";
import {
  browserFileServices,
  type PickerWindow,
} from "@/ui/shared/file-access";
import type { Services } from "@/ui/shared/services";
import { fakeFileHandle, fakeHandleStore } from "@@/test/fakes/file-handle";
import { fakeSiteServices } from "@@/test/helpers/services";
import { createOnboarding } from "./controller.svelte";

/**
 * One Chrome profile on two computers: the config is the profile's (storage.sync,
 * shared through fakeBrowser), while each computer has its own snapshot and its
 * own handles (IndexedDB). The file on disk is the same, so both handles read it.
 */
function computer(
  bytes: Uint8Array,
  handles: ReturnType<typeof fakeHandleStore>,
) {
  let snapshot: TrackerSnapshot | null = null;
  const stores: ServiceStores = {
    ...chromeStores(),
    snapshot: {
      read: async () => snapshot,
      write: async (s) => {
        snapshot = s;
      },
    },
  };
  const service = new TrackerService({
    backends: createBackendFactory({ providers: [excelFileProvider(handles)] }),
    now: () => 1000,
    stores,
  });
  const picker: PickerWindow = {
    showOpenFilePicker: async () => [
      fakeFileHandle({ name: "Jobs.xlsx", bytes }),
    ],
  };
  return { service, handles, stores, picker, last: () => snapshot };
}

describe("two computers of one profile (PRD §7.3)", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("A still loads the file after B opened the same file from set-up", async () => {
    const bytes = await newWorkbook("single");
    const a = computer(
      bytes,
      fakeHandleStore({ X: fakeFileHandle({ name: "Jobs.xlsx", bytes }) }),
    );
    await a.service.open({
      type: "excel-file",
      fileId: "X",
      name: "Jobs.xlsx",
    });

    // B has the synced config but never opened the file here.
    const b = computer(bytes, fakeHandleStore());
    const seen = await b.service.load({ maxAgeMs: 0 });
    expect(seen.error?.code).toBe("FileNotHere");

    const services = {
      rpc: vi.fn(async (method: string, params: unknown) => {
        if (method === "tracker.inspect")
          return b.service.inspect(
            params as { type: "excel-file"; fileId: string },
          );
        if (method === "tracker.open")
          return b.service.open(params as OpenParams);
        throw new Error(`unexpected ${method}`);
      }),
      files: browserFileServices(b.handles, b.picker),
      sites: fakeSiteServices(),
      auth: {
        getToken: vi.fn(async () => "tok"),
        signOut: vi.fn(async () => {}),
      },
      pick: { spreadsheet: vi.fn(), folder: vi.fn() },
      snapshots: { read: b.stores.snapshot.read, subscribe: vi.fn() },
    } as unknown as Services;
    const ctl = createOnboarding(services, {});
    ctl.chooseExcel();
    await ctl.chooseExisting();
    expect(ctl.step).toBe("sites");

    expect(await readBackendConfig()).toEqual({
      type: "excel-file",
      id: "X",
      name: "Jobs.xlsx",
    });
    expect(b.handles.ids()).toEqual(["X"]);
    const fromA = await a.service.load({ maxAgeMs: 0 });
    expect(fromA.error).toBeUndefined();
    expect(fromA.source?.id).toBe("X");
  });
});
