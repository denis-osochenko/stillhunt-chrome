// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ADD_SITE_URL, PRODUCT_NAME, SITE_REQUEST_URL } from "@/config";
import SiteList from "./SiteList.svelte";

afterEach(() => {
  cleanup();
});

const base = { on: {}, onToggle: () => {} };

describe("SiteList", () => {
  it("renders the site name and blurb", () => {
    render(SiteList, { props: { ...base, variant: "checkbox" } });
    expect(screen.getByText("LinkedIn")).toBeTruthy();
    expect(screen.getByText(/Dims jobs from your tracker/)).toBeTruthy();
  });

  it("uses a checkbox in the checkbox variant", () => {
    render(SiteList, { props: { ...base, variant: "checkbox" } });
    expect(screen.getByRole("checkbox", { name: "LinkedIn" })).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("uses a switch in the switch variant", () => {
    render(SiteList, { props: { ...base, variant: "switch" } });
    expect(screen.getByRole("switch", { name: "LinkedIn" })).toBeTruthy();
  });

  it("reflects the on state", () => {
    render(SiteList, {
      props: { ...base, variant: "switch", on: { linkedin: true } },
    });
    const el = screen.getByRole("switch") as HTMLInputElement;
    expect(el.checked).toBe(true);
  });

  it("the box shows `on`, not the click, until the caller changes it", async () => {
    const onToggle = vi.fn();
    render(SiteList, { props: { ...base, variant: "checkbox", onToggle } });
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    await fireEvent.click(box);
    expect(onToggle).toHaveBeenCalledWith("linkedin", true);
    expect(box.checked).toBe(false);
  });

  it("calls onToggle with the next value", async () => {
    const onToggle = vi.fn();
    render(SiteList, { props: { ...base, variant: "checkbox", onToggle } });
    await fireEvent.click(screen.getByRole("checkbox"));
    expect(onToggle).toHaveBeenCalledWith("linkedin", true);
    cleanup();
    const off = vi.fn();
    render(SiteList, {
      props: {
        variant: "checkbox",
        on: { linkedin: true },
        onToggle: off,
      },
    });
    await fireEvent.click(screen.getByRole("checkbox"));
    expect(off).toHaveBeenCalledWith("linkedin", false);
  });

  it("disables the busy site and everything when disabled", () => {
    render(SiteList, {
      props: { ...base, variant: "checkbox", busy: "linkedin" },
    });
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(
      true,
    );
    cleanup();
    render(SiteList, {
      props: { ...base, variant: "checkbox", disabled: true },
    });
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(
      true,
    );
  });

  it("enables the toggle when idle", () => {
    render(SiteList, { props: { ...base, variant: "checkbox" } });
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(
      false,
    );
  });

  it("shows the safety note in a closed details by default", () => {
    render(SiteList, { props: { ...base, variant: "checkbox" } });
    const details = document.querySelector("details");
    expect(details).toBeTruthy();
    expect(details?.open).toBe(false);
    expect(details?.querySelector("summary")?.textContent).toBe("Is it safe?");
    expect(details?.textContent).toContain(
      `${PRODUCT_NAME} is built to stay on the quiet side`,
    );
    expect(details?.textContent).toContain("so the decision is yours");
  });

  it("shows the safety note as a block when noteOpen", () => {
    render(SiteList, {
      props: { ...base, variant: "checkbox", noteOpen: true },
    });
    expect(document.querySelector("details")).toBeNull();
    expect(screen.getByText("Is it safe?")).toBeTruthy();
    expect(screen.getByText(/so the decision is yours/)).toBeTruthy();
  });

  it("links the request form and the contributor guide", () => {
    render(SiteList, { props: { ...base, variant: "checkbox" } });
    const ask = screen.getByRole("link", { name: "Ask for it" });
    const add = screen.getByRole("link", { name: "add it yourself" });
    expect(ask.getAttribute("href")).toBe(SITE_REQUEST_URL);
    expect(add.getAttribute("href")).toBe(ADD_SITE_URL);
    for (const a of [ask, add]) {
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noreferrer");
    }
  });

  it("renders the extra snippet per site", () => {
    const extra = createRawSnippet<[{ id: string }]>((site) => ({
      render: () => `<span>extra for ${site().id}</span>`,
    }));
    render(SiteList, { props: { ...base, variant: "switch", extra } });
    expect(screen.getByText("extra for linkedin")).toBeTruthy();
  });
});
