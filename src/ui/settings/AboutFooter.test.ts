// @vitest-environment happy-dom
import { screen } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { ABOUT, renderSection } from "@@/test/helpers/services";
import AboutFooter from "./AboutFooter.svelte";

describe("AboutFooter", () => {
  it("the footer shows the version and both links", () => {
    renderSection(AboutFooter, {});
    const footer = screen.getByRole("contentinfo");
    expect(footer.textContent).toContain(ABOUT.version);
    expect(
      screen.getByRole("link", { name: "Privacy policy" }).getAttribute("href"),
    ).toBe(ABOUT.privacyUrl);
    expect(
      screen
        .getByRole("link", { name: "Report a problem" })
        .getAttribute("href"),
    ).toBe(ABOUT.issuesUrl);
  });
});
