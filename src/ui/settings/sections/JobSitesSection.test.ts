// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { siteNames } from "@/sites/catalog";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import { fakeSiteServices, renderSection } from "@@/test/helpers/services";
import JobSitesSection from "./JobSitesSection.svelte";

function snap(
  settings?: Record<string, string>,
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [...SEED_LABELS],
      categories: [...SEED_CATEGORIES],
      ...(settings ? { settings } : {}),
    },
    rows: [],
    unknownLabels: [],
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    readOnly: false,
    ...over,
  };
}

const sw = () => screen.getByRole("switch") as HTMLInputElement;
const render = (
  s: TrackerSnapshot,
  sites = fakeSiteServices(),
  rpc: unknown = vi.fn(),
) => renderSection(JobSitesSection, { snapshot: s, rpc }, { sites });

describe("JobSitesSection", () => {
  it("renders title, description and an off switch by default", async () => {
    render(snap());
    expect(screen.getByText("Job sites")).not.toBeNull();
    expect(
      screen.getByText(
        "Saved in your sheet; Chrome asks for access in each browser.",
      ),
    ).not.toBeNull();
    expect(sw().checked).toBe(false);
  });

  it("switching on with access granted chooses On", async () => {
    const sites = fakeSiteServices({ grant: vi.fn(async () => true) });
    render(snap(), sites);
    await fireEvent.click(sw());
    await waitFor(() =>
      expect(sites.choose).toHaveBeenCalledWith("linkedin", true),
    );
    expect(sites.grant).toHaveBeenCalledWith("linkedin");
  });

  it("a refused request stays off and does not choose", async () => {
    const sites = fakeSiteServices();
    render(snap(), sites);
    await fireEvent.click(sw());
    await waitFor(() => expect(sites.grant).toHaveBeenCalled());
    await waitFor(() => expect(sw().checked).toBe(false));
    expect(sites.choose).not.toHaveBeenCalled();
  });

  it("switching off chooses Off", async () => {
    const sites = fakeSiteServices({ granted: vi.fn(async () => true) });
    render(snap({ linkedinPages: "On" }), sites);
    await waitFor(() => expect(sw().checked).toBe(true));
    await fireEvent.click(sw());
    await waitFor(() =>
      expect(sites.choose).toHaveBeenCalledWith("linkedin", false),
    );
    expect(sites.grant).not.toHaveBeenCalled();
  });

  it("a failed write shows the reason", async () => {
    const sites = fakeSiteServices({
      grant: vi.fn(async () => true),
      choose: vi.fn(async () => ({
        status: "failed" as const,
        error: {
          code: "ReadOnly" as const,
          message: "This spreadsheet is view-only.",
        },
      })),
    });
    render(snap(), sites);
    await fireEvent.click(sw());
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "Could not save: This spreadsheet is view-only.",
      ),
    );
  });

  it("a queued write says it will be saved later", async () => {
    const sites = fakeSiteServices({
      grant: vi.fn(async () => true),
      choose: vi.fn(async () => ({
        status: "queued" as const,
        id: "q1",
        error: { code: "Offline" as const, message: "offline" },
      })),
    });
    render(snap(), sites);
    await fireEvent.click(sw());
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "will be saved when the tracker is reachable",
      ),
    );
  });

  it("On in the sheet without access shows the line; Allow only grants", async () => {
    const sites = fakeSiteServices({ grant: vi.fn(async () => true) });
    render(snap({ linkedinPages: "On" }), sites);
    expect(
      screen.getByText(/On in your tracker, not allowed in this browser\./),
    ).not.toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(sites.grant).toHaveBeenCalledWith("linkedin");
    expect(sites.choose).not.toHaveBeenCalled();
  });

  it("a view-only tracker shows the view-only line and the switch still works", async () => {
    const sites = fakeSiteServices({ grant: vi.fn(async () => true) });
    render(snap(undefined, { readOnly: true }), sites);
    expect(
      screen.getByText(
        "View-only spreadsheet: your choice applies to this browser only.",
      ),
    ).not.toBeNull();
    await fireEvent.click(sw());
    await waitFor(() =>
      expect(sites.choose).toHaveBeenCalledWith("linkedin", true),
    );
  });

  it("invalid sheet text shows the note", () => {
    render(snap({ linkedinPages: "maybe" }));
    expect(
      screen.getByText(
        '"maybe" in the Settings tab is not On or Off; using Off.',
      ),
    ).not.toBeNull();
  });

  it("Fresh posts shows only while granted", async () => {
    const { unmount } = render(snap());
    expect(screen.queryByRole("combobox", { name: /Fresh posts/ })).toBeNull();
    unmount();
    render(snap(), fakeSiteServices({ granted: vi.fn(async () => true) }));
    const s = await screen.findByRole("combobox", { name: /Fresh posts/ });
    expect((s as HTMLSelectElement).value).toBe("12");
  });

  it("Fresh posts saves through tracker.setSetting", async () => {
    const rpc = vi.fn(async () => ({ status: "done", result: null }));
    render(snap(), fakeSiteServices({ granted: vi.fn(async () => true) }), rpc);
    const s = await screen.findByRole("combobox", { name: /Fresh posts/ });
    fireEvent.change(s, { target: { value: "24" } });
    expect(rpc).toHaveBeenCalledWith("tracker.setSetting", {
      key: "freshHours",
      value: "24",
    });
  });

  it("the Fresh posts hint names the site from the catalog", async () => {
    const sites = fakeSiteServices({ granted: vi.fn(async () => true) });
    render(snap({ linkedinPages: "On" }), sites);
    expect(
      await screen.findByText(
        `Posts newer than this stand out on ${siteNames()}.`,
      ),
    ).not.toBeNull();
  });

  it("Fresh posts is plain text on a view-only tracker", async () => {
    render(
      snap({ freshHours: "abc" }, { readOnly: true }),
      fakeSiteServices({ granted: vi.fn(async () => true) }),
    );
    expect(await screen.findByText("Fresh posts: 12 hours")).not.toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText(/"abc" in the Settings tab/)).not.toBeNull();
  });

  it.each([true, false])(
    "the switch of a file works only while the file can be used (%s)",
    (usable) => {
      render(
        snap(undefined, {
          backend: "excel",
          source: { id: "f1", name: "Jobs.xlsx" },
          readOnly: !usable,
          ...(usable
            ? {}
            : { error: { code: "AccessNeeded" as const, message: "" } }),
        }),
      );
      expect(sw().disabled).toBe(!usable);
    },
  );

  it("an Excel tracker that can't be written has no view-only line", async () => {
    render(
      snap(undefined, {
        backend: "excel",
        readOnly: true,
        error: { code: "AccessNeeded", message: "x" },
      }),
    );
    expect(document.body.textContent).not.toMatch(/view-only|spreadsheet/i);
    expect(
      screen.getByText(
        "Saved in your file; Chrome asks for access in each browser.",
      ),
    ).toBeTruthy();
  });
});
