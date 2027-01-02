// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { toneFromColour } from "@/tracker/tone";
import StatusPill from "./StatusPill.svelte";

afterEach(() => {
  cleanup();
});

const pillOf = (label: string) =>
  must(screen.getByText(label).closest<HTMLElement>(".sh-pill"));

describe("StatusPill", () => {
  it("passes the tone's light and dark colours as custom properties", () => {
    const tone = must(toneFromColour("#B6D7A8"));
    render(StatusPill, { props: { label: "Interview", tone } });
    const pill = pillOf("Interview");
    expect(pill.classList.contains("sh-pill")).toBe(true);
    for (const mode of ["light", "dark"] as const)
      for (const k of ["bg", "ink", "dot"] as const)
        expect(pill.style.getPropertyValue(`--tone-${k}-${mode}`)).toBe(
          tone[mode][k],
        );
  });

  it("sets no custom properties without a tone, so the neutral tokens show", () => {
    render(StatusPill, { props: { label: "Offer", tone: null } });
    const pill = pillOf("Offer");
    expect(pill.getAttribute("style")).toBeNull();
    expect(pill.classList.contains("sh-pill")).toBe(true);
  });

  it("shows the count only when given, including 0", () => {
    const { unmount } = render(StatusPill, {
      props: { label: "Saved", tone: null },
    });
    expect(document.querySelector(".count")).toBeNull();
    unmount();
    render(StatusPill, { props: { label: "Saved", tone: null, count: 0 } });
    expect(document.querySelector(".count")?.textContent).toBe("0");
    cleanup();
    render(StatusPill, { props: { label: "Saved", tone: null, count: 3 } });
    expect(document.querySelector(".count")?.textContent).toBe("3");
  });
});

describe("StatusPill count", () => {
  it("is separated from the label for screen readers and drawn at full ink", () => {
    render(StatusPill, {
      props: { label: "Applied", tone: null, count: 1 },
    });
    const pill = pillOf("Applied");
    expect(pill.textContent).toBe("Applied, 1");
    expect(pill.querySelector(".sr-only")?.textContent).toBe(", ");
    const style = readFileSync("src/ui/kit/StatusPill.svelte", "utf8");
    expect(style).not.toContain("opacity");
  });
});
