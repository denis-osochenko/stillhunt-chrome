// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DETAILS } from "@@/test/helpers/my-details";
import { must } from "@@/test/helpers/must";
import { inMain, live, mountPopup, snap } from "@@/test/helpers/popup";
import { until } from "@@/test/helpers/until";

afterEach(() => {
  cleanup();
});

describe("Popup details band", () => {
  const details = [...DETAILS];
  const button = (name: string) => screen.getByRole("button", { name });
  const company = () => screen.findByLabelText<HTMLInputElement>(/^Company/);

  it("comes last in main, after the form's footer, and leaves the first focus to Company", async () => {
    mountPopup(snap({ details }));
    const first = await company();
    expect(document.activeElement).toBe(first);
    const main = must(document.querySelector("main"));
    const band = screen.getByRole("region", { name: "My details" });
    expect(main.lastElementChild).toBe(band);
    const names = within(main)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent.trim());
    expect(names.slice(-5)).toEqual([
      "Clear",
      "Add to tracker",
      "Edit",
      "Copy Full name",
      "Copy Email",
    ]);
  });

  it("a copy keeps the focus, the typed form, its draft and what is added", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const s = mountPopup(snap({ details }));
      await fireEvent.input(await company(), { target: { value: "Acme" } });
      await vi.advanceTimersByTimeAsync(2000); // the draft is written
      vi.mocked(s.drafts.write).mockClear();
      button("Copy Email").focus();
      await fireEvent.click(button("Copy Email"));
      expect(s.copy).toHaveBeenCalledExactlyOnceWith("ann@example.test");
      await until(() => expect(live().textContent).toBe("Email copied"));
      await vi.advanceTimersByTimeAsync(3000);
      expect(live().textContent).toBe("");
      expect(document.activeElement).toBe(button("Copy Email"));
      expect(s.close).not.toHaveBeenCalled();
      expect((await company()).value).toBe("Acme");
      expect(s.drafts.write).not.toHaveBeenCalled();
      await fireEvent.click(button("Add to tracker"));
      expect(s.rpc).toHaveBeenCalledExactlyOnceWith("tracker.insertRow", {
        company: "Acme",
        title: "",
        link: "https://x.test/j",
        status: "Saved",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stands under the confirmation, and its message is not read out again after a copy", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mountPopup(snap({ details }));
      await fireEvent.input(await company(), { target: { value: "Acme" } });
      await fireEvent.click(button("Add to tracker"));
      await inMain().findByRole("button", { name: "Add another" });
      const said = live().textContent;
      expect(said).not.toBe("");
      await fireEvent.click(button("Copy Email"));
      await until(() => expect(live().textContent).toBe("Email copied"));
      await vi.advanceTimersByTimeAsync(2100);
      expect(live().textContent).toBe("");
      // The next message of the form is announced again.
      await fireEvent.click(button("Add another"));
      await fireEvent.input(await company(), { target: { value: "Globex" } });
      await fireEvent.click(button("Add to tracker"));
      await until(() => expect(live().textContent).toBe(said));
    } finally {
      vi.useRealTimers();
    }
  });

  it("a failed copy is told in the same region", async () => {
    mountPopup(snap({ details }), {
      copy: vi.fn(async () => Promise.reject(new Error("denied"))),
    });
    await company();
    await fireEvent.click(button("Copy Full name"));
    await until(() =>
      expect(live().textContent).toBe("Couldn't copy Full name"),
    );
  });

  it("Edit, and Add when nothing is filled in, open Settings at the section and close the popup", async () => {
    let s = mountPopup(snap({ details }));
    await company();
    await fireEvent.click(button("Edit"));
    expect(s.openDetails).toHaveBeenCalledOnce();
    await until(() => expect(s.close).toHaveBeenCalled());
    cleanup();
    s = mountPopup(snap());
    await company();
    await fireEvent.click(button("Add"));
    expect(s.openDetails).toHaveBeenCalledOnce();
  });

  it.each([
    ["a lapsed sign-in", { error: { code: "AuthExpired", message: "x" } }],
    ["a view-only tracker", { readOnly: true }],
  ] as const)("%s: the details without Edit", async (_, over) => {
    mountPopup(snap({ details, ...over }));
    await screen.findByRole("button", { name: "Copy Email" });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    cleanup();
    mountPopup(snap(over));
    await inMain().findByRole("button", { name: /Sign in|Open sheet/ });
    expect(screen.queryByRole("region", { name: "My details" })).toBeNull();
  });
});
