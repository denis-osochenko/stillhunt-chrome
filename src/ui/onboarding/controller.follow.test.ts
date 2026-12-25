// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Services } from "@/ui/shared/services";
import { snap, TRACKER_PREVIEW } from "@@/test/helpers/onboarding";
import { fakeFileServices, fakeSiteServices } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import { createOnboarding } from "./controller.svelte";

describe("createOnboarding: the profile's file arrives while set-up is open (Excel PRD §7.3)", () => {
  const late = (id = "f1") =>
    snap({
      backend: "excel",
      source: { id, name: "Jobs.xlsx" },
      error: { code: "FileNotHere", message: "not here" },
    });
  const open = (current: TrackerSnapshot | null) =>
    createOnboarding(
      {
        rpc: vi.fn(async (method: string) =>
          method === "tracker.inspect" ? TRACKER_PREVIEW : snap(),
        ),
        sites: fakeSiteServices(),
        files: fakeFileServices({
          pickExisting: vi.fn(async () => ({ id: "n", name: "Mine.xlsx" })),
        }),
      } as unknown as Services,
      { current },
    );

  it("goes on at Create or open and names the file", () => {
    const ctl = open(null);
    expect(ctl.step).toBe("storage");
    ctl.follow(late());
    expect(ctl.step).toBe("newOrExisting");
    expect(ctl.elsewhereName).toBe("Jobs.xlsx");
    expect(ctl.switching).toBe(false);
  });

  it("stays where the user is for the same file, or for any other state", () => {
    const ctl = open(late());
    ctl.back();
    ctl.follow(late());
    expect(ctl.step).toBe("storage");
    ctl.follow(snap());
    expect(ctl.elsewhereName).toBe("Jobs.xlsx");
  });

  it("is ignored once a tracker is connected", async () => {
    const ctl = open(null);
    ctl.chooseExcel();
    ctl.chooseExisting();
    await until(() => expect(ctl.result).not.toBeNull());
    ctl.follow(late());
    expect(ctl.elsewhereName).toBe("");
  });
});
