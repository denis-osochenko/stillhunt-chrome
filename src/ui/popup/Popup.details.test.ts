// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail } from "@/tracker/details";
import { must } from "@@/test/helpers/must";
import { inMain, live, mountPopup, snap } from "@@/test/helpers/popup";
import { until } from "@@/test/helpers/until";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const d = (name: string, value: string): Detail => ({ name, value, row: 2 });
const DETAILS = [
  d("LinkedIn", "https://linkedin.com/in/alex"),
  d("Website", ""),
  d("Email", "a@b.c"),
];
const filled = (over: Partial<TrackerSnapshot> = {}) =>
  snap({ details: DETAILS, ...over });

const band = () => document.querySelector("main > section.pp-details");
const copy = (name: string) =>
  screen.getByRole("button", { name: `Copy ${name}` });
const edit = () => screen.queryByRole("button", { name: "Edit" });
const company = () =>
  screen.findByLabelText(/^Company/) as Promise<HTMLInputElement>;
const headingRow = () => must(band()?.querySelector(".head")).textContent;
/** The form's message for a row already in the tracker. */
const duplicate = () =>
  filled({
    rows: [
      {
        ref: { key: "acme\u0000", rowNumber: 2 },
        company: "Acme",
        title: "",
        status: ["Applied"],
        extra: {},
      },
    ],
  });
const source = () => readFileSync("src/ui/popup/DetailsBand.svelte", "utf8");

describe("Popup details band", () => {
  it("renders the band as the last element of main in the form, added, sign-in and read-only views, and not in set-up", async () => {
    const expectLast = async () => {
      await until(() => expect(band()).toBeTruthy());
      expect(document.querySelector("main")?.lastElementChild).toBe(band());
    };
    mountPopup(filled());
    await company();
    await expectLast();
    await fireEvent.input(await company(), { target: { value: "Globex" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await screen.findByRole("button", { name: "Add another" });
    await expectLast();
    cleanup();

    mountPopup(filled({ error: { code: "AuthExpired", message: "x" } }));
    await screen.findByRole("button", { name: "Sign in" });
    await expectLast();
    cleanup();

    mountPopup(filled({ readOnly: true }));
    await screen.findByRole("button", { name: "Open sheet" });
    await expectLast();
    cleanup();

    mountPopup(snap({ backend: null, details: DETAILS }));
    await screen.findByRole("button", { name: "Set up tracker" });
    expect(band()).toBeNull();
  });

  it("names each button “Copy <name>” and puts the value in its title", async () => {
    mountPopup(filled());
    await company();
    const buttons = [...document.querySelectorAll(".pp-details li button")];
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Copy LinkedIn",
      "Copy Email",
    ]);
    expect(copy("LinkedIn").getAttribute("title")).toBe(
      "https://linkedin.com/in/alex",
    );
    expect(copy("LinkedIn").textContent?.trim()).toBe("LinkedIn");
    expect(band()?.querySelector("[role=status], [aria-live]")).toBeNull();
    expect(document.querySelectorAll("[role=status]")).toHaveLength(1);
  });

  it("a click shows “LinkedIn copied” in the heading row and in the visually hidden role=status element, keeps focus on the button and keeps the Company text", async () => {
    const s = mountPopup(filled());
    const input = await company();
    await fireEvent.input(input, { target: { value: "Glob" } });
    const button = copy("LinkedIn");
    button.focus();
    await fireEvent.click(button);
    await until(() => expect(live().textContent).toBe("LinkedIn copied"));
    expect(headingRow()).toContain("LinkedIn copied");
    expect(
      inMain().getByText("LinkedIn copied").getAttribute("aria-hidden"),
    ).toBe("true");
    expect(edit()).toBeNull();
    // Same element, never disabled: focus stays.
    expect(copy("LinkedIn")).toBe(button);
    expect(document.activeElement).toBe(button);
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(button.dataset.state).toBe("copied");
    expect(copy("Email").dataset.state).toBeUndefined();
    expect(input.value).toBe("Glob");
    expect(s.rpc).not.toHaveBeenCalled();
  });

  it("after 2000 ms the heading row shows Edit again and the role=status element is empty, also when the form had a message before the copy", async () => {
    mountPopup(duplicate());
    await fireEvent.input(await company(), { target: { value: "Acme" } });
    await until(() =>
      expect(live().textContent).toContain("Already in tracker"),
    );
    vi.useFakeTimers();
    await fireEvent.click(copy("Email"));
    await vi.advanceTimersByTimeAsync(1999);
    expect(live().textContent).toBe("Email copied");
    await vi.advanceTimersByTimeAsync(1);
    expect(edit()).toBeTruthy();
    expect(headingRow()).not.toContain("copied");
    expect(copy("Email").dataset.state).toBeUndefined();
    expect(live().textContent).toBe("");
  });

  it("the role=status element reads the form's next message after a copy", async () => {
    mountPopup(duplicate());
    const input = await company();
    await fireEvent.input(input, { target: { value: "Acme" } });
    vi.useFakeTimers();
    await fireEvent.click(copy("Email"));
    await vi.advanceTimersByTimeAsync(2000);
    expect(live().textContent).toBe("");
    // The message goes and the same one comes back: it is news again.
    await fireEvent.input(input, { target: { value: "Globex" } });
    await fireEvent.input(input, { target: { value: "Acme" } });
    expect(live().textContent).toContain("Already in tracker");
  });

  it("empties the role=status element for a tick when a copy repeats the words still showing", async () => {
    mountPopup(filled());
    await company();
    await fireEvent.click(copy("Email"));
    await until(() => expect(live().textContent).toBe("Email copied"));
    const seen: string[] = [];
    const observer = new MutationObserver(() =>
      seen.push(live().textContent ?? ""),
    );
    observer.observe(live(), {
      childList: true,
      characterData: true,
      subtree: true,
    });
    await fireEvent.click(copy("Email"));
    await until(() => expect(seen.at(-1)).toBe("Email copied"));
    observer.disconnect();
    expect(seen).toContain("");
  });

  it("cuts a long name in the heading row, never the word that tells the outcome", async () => {
    const name = "Portfolio with the case studies of 2026";
    mountPopup(snap({ details: [d(name, "v")] }));
    await company();
    await fireEvent.click(copy(name));
    await until(() => expect(live().textContent).toBe(`${name} copied`));
    expect(headingRow()).toContain("Portfolio with the case… copied");
  });

  it("a rejecting copyText shows “Couldn't copy LinkedIn”", async () => {
    mountPopup(filled(), {
      copyText: vi.fn(() => Promise.reject(new Error("denied"))),
    });
    await company();
    await fireEvent.click(copy("LinkedIn"));
    await until(() =>
      expect(live().textContent).toBe("Couldn't copy LinkedIn"),
    );
    expect(headingRow()).toContain("Couldn't copy LinkedIn");
    expect(copy("LinkedIn").dataset.state).toBe("failed");
  });

  it("Edit is absent when read-only or signed out, and calls openDetails otherwise", async () => {
    mountPopup(filled({ readOnly: true }));
    await until(() => expect(band()).toBeTruthy());
    expect(edit()).toBeNull();
    cleanup();
    mountPopup(filled({ error: { code: "AuthExpired", message: "x" } }));
    await until(() => expect(band()).toBeTruthy());
    expect(edit()).toBeNull();
    cleanup();
    const s = mountPopup(filled());
    await company();
    await fireEvent.click(must(edit()));
    expect(s.openDetails).toHaveBeenCalledOnce();
    await until(() => expect(s.close).toHaveBeenCalled());
  });

  it("shows the hint row with “Save what you paste often.” and Add when no detail has a value", async () => {
    const s = mountPopup(snap({ details: [d("Email", "")] }));
    await company();
    expect(inMain().getByRole("heading", { name: "My details" })).toBeTruthy();
    expect(inMain().getByText("Save what you paste often.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Copy / })).toBeNull();
    expect(edit()).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(s.openDetails).toHaveBeenCalledOnce();
  });

  it("shows markup-like and non-Latin names as text and copies the exact value", async () => {
    const value = '"名前" <x> 🙂';
    const s = mountPopup(snap({ details: [d("<b>R&D</b>", value)] }));
    await company();
    const button = copy("<b>R&D</b>");
    expect(button.textContent?.trim()).toBe("<b>R&D</b>");
    expect(band()?.querySelector("b")).toBeNull();
    await fireEvent.click(button);
    expect(s.copyText).toHaveBeenCalledExactlyOnceWith(value);
  });

  it("lists forty details in order inside a list that scrolls within the band", async () => {
    const names = Array.from({ length: 40 }, (_, i) => `Detail ${i + 1}`);
    mountPopup(snap({ details: names.map((n) => d(n, "v")) }));
    await company();
    const buttons = screen.getAllByRole("button", { name: /^Copy / });
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(
      names.map((n) => `Copy ${n}`),
    );
    const list = must(/\n {2}ul {([^}]*)}/.exec(source())?.[1]);
    expect(list).toMatch(/overflow-y: auto;/);
    const max = must(/max-height:([^;]*);/.exec(list)?.[1]);
    expect(max).toContain("var(--sh-control-sm)");
    expect(max).toContain("var(--sh-space-2)");
    // The band keeps its size; the form above gives way.
    expect(source()).toMatch(/\.pp-details {[^}]*flex: none;/);
  });

  it("the band's styles name no theme selector", () => {
    expect(source()).not.toMatch(/prefers-color-scheme|data-theme/);
  });

  it("Company keeps the initial focus with the band shown", async () => {
    mountPopup(filled());
    const input = await company();
    await until(() => expect(band()).toBeTruthy());
    expect(document.activeElement).toBe(input);
  });
});
