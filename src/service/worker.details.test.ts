import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import {
  CONTENT_SENDER,
  PAGE_SENDER,
  sendAs,
  sendMessagesAs,
} from "@@/test/helpers/rpc";
import { callRpc, type RpcMap } from "./contract/tracker-rpc";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { WriteOutcome } from "./contract/outcomes";
import { startWorker } from "./worker";

const snap = { rows: [], pendingWrites: 0 } as unknown as TrackerSnapshot;
const done: WriteOutcome = { status: "done", result: null };

function fakeService() {
  return {
    load: vi.fn(async () => snap),
    write: vi.fn(async (): Promise<WriteOutcome> => done),
    retry: vi.fn(async () => {}),
    create: vi.fn(async () => ({ snapshot: snap, folderMoveFailed: false })),
    open: vi.fn(async () => snap),
    discardPending: vi.fn(async () => {}),
    inspect: vi.fn(async (): Promise<never> => {
      throw new TrackerError("Unknown", "Not available yet");
    }),
    disconnect: vi.fn(async () => snap),
    reconnect: vi.fn(async () => snap),
    cancelPending: vi.fn(async () => "cancelled" as const),
    ackFailed: vi.fn(async () => {}),
  };
}

/** Each detail call with the write it must make; the names are the ones the pages send. */
const CASES: [keyof RpcMap, RpcMap[keyof RpcMap]["params"], unknown][] = [
  [
    "tracker.renameDetail",
    { name: "Email", newName: "Work email" },
    { type: "renameDetail", name: "Email", newName: "Work email" },
  ],
  [
    "tracker.setDetailValue",
    { name: "Phone", value: "+48 555" },
    { type: "setDetailValue", name: "Phone", value: "+48 555" },
  ],
  [
    "tracker.addDetail",
    { name: "Blog", value: "https://example.com" },
    { type: "addDetail", name: "Blog", value: "https://example.com" },
  ],
  [
    "tracker.removeDetail",
    { name: "GitHub" },
    { type: "removeDetail", name: "GitHub" },
  ],
  [
    "tracker.restoreDetail",
    { name: "GitHub", value: "octo", after: "Website" },
    { type: "restoreDetail", name: "GitHub", value: "octo", after: "Website" },
  ],
];

describe("startWorker: My details writes", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    sendMessagesAs(PAGE_SENDER);
  });

  it.each(CASES)(
    "%s hands the matching write to the service and returns its outcome",
    async (rpc, params, op) => {
      const service = fakeService();
      startWorker({ service, openOptions: async () => {}, onOnline: () => {} });
      const outcome = await callRpc(rpc, params as never);
      expect(service.write).toHaveBeenCalledTimes(1);
      expect(service.write).toHaveBeenCalledWith(op);
      expect(outcome).toEqual(done);
    },
  );

  it("returns a queued outcome unchanged", async () => {
    const service = fakeService();
    const queued: WriteOutcome = {
      status: "queued",
      error: { code: "Offline", message: "Offline" },
      id: "00000000-0000-4000-8000-000000000000",
    };
    service.write.mockResolvedValueOnce(queued);
    startWorker({ service, openOptions: async () => {}, onOnline: () => {} });
    expect(await callRpc("tracker.removeDetail", { name: "GitHub" })).toEqual(
      queued,
    );
  });

  it.each(CASES)(
    "%s is refused to a content script and writes nothing",
    async (rpc, params) => {
      const service = fakeService();
      startWorker({ service, openOptions: async () => {}, onOnline: () => {} });
      expect(
        await sendAs(CONTENT_SENDER, { rpc, params: params as object }),
      ).toMatchObject({
        ok: false,
        error: { code: "BadRequest", message: "Not allowed" },
      });
      expect(service.write).not.toHaveBeenCalled();
    },
  );

  it.each(CASES)(
    "%s with malformed params is refused before the service",
    async (rpc) => {
      const service = fakeService();
      startWorker({ service, openOptions: async () => {}, onOnline: () => {} });
      expect(
        await sendAs(PAGE_SENDER, { rpc, params: { name: "" } }),
      ).toMatchObject({ ok: false, error: { code: "BadRequest" } });
      expect(service.write).not.toHaveBeenCalled();
    },
  );

  it("is refused like the other writes while storage is not protected", async () => {
    const MSG = `${PRODUCT_NAME} could not protect its stored data. Restart Chrome and try again.`;
    const service = fakeService();
    const ready = vi.fn(async () => false);
    startWorker({
      service,
      openOptions: async () => {},
      onOnline: () => {},
      ready,
    });
    await new Promise((r) => setTimeout(r, 0));
    for (const [rpc, params] of CASES) {
      expect(
        await sendAs(PAGE_SENDER, { rpc, params: params as object }),
      ).toMatchObject({ ok: false, error: { code: "Unknown", message: MSG } });
    }
    expect(service.write).not.toHaveBeenCalled();
  });
});

describe("startWorker: ui.openOptions section", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    sendMessagesAs(PAGE_SENDER);
  });

  it("passes my-details on to openOptions", async () => {
    const openOptions = vi.fn(async () => {});
    startWorker({
      service: fakeService(),
      openOptions,
      onOnline: () => {},
    });
    await callRpc("ui.openOptions", { section: "my-details" });
    expect(openOptions).toHaveBeenCalledWith("my-details");
  });

  it("passes no section when none is asked for", async () => {
    const openOptions = vi.fn(async () => {});
    startWorker({
      service: fakeService(),
      openOptions,
      onOnline: () => {},
    });
    await callRpc("ui.openOptions", undefined);
    expect(openOptions).toHaveBeenCalledWith(undefined);
  });

  it("refuses an unknown section without opening anything", async () => {
    const openOptions = vi.fn(async () => {});
    startWorker({
      service: fakeService(),
      openOptions,
      onOnline: () => {},
    });
    expect(
      await sendAs(PAGE_SENDER, {
        rpc: "ui.openOptions",
        params: { section: "appearance" },
      }),
    ).toMatchObject({ ok: false, error: { code: "BadRequest" } });
    expect(openOptions).not.toHaveBeenCalled();
  });
});
