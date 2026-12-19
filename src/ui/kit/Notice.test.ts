// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { snippet } from "@@/test/helpers/kit";
import Notice from "./Notice.svelte";

afterEach(() => {
  cleanup();
});

describe("Notice", () => {
  it("renders the title, the children and the given role", () => {
    render(Notice, {
      props: {
        title: "Can't reach Google",
        role: "alert",
        children: snippet("<p>Check the link.</p>"),
      },
    });
    const notice = document.querySelector(".sh-notice");
    expect(notice?.getAttribute("role")).toBe("alert");
    expect(notice?.textContent).toContain("Can't reach Google");
    expect(screen.getByText("Check the link.")).toBeTruthy();
  });

  it("carries no role when none is given", () => {
    render(Notice, {
      props: { title: "Heads up", children: snippet("<span></span>") },
    });
    expect(document.querySelector(".sh-notice")?.hasAttribute("role")).toBe(
      false,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
