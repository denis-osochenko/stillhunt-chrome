// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { toneFromColour } from "@/tracker/tone";
import { inMain, mountPopup, snap } from "@@/test/helpers/popup";
import { must } from "@@/test/helpers/must";
import {
  addStatus,
  openStatus,
  statusField,
  statusShown,
} from "@@/test/helpers/picker";

afterEach(cleanup);

const tracker = () => {
  const s = snap();
  must(s.schema).categories = [...SEED_CATEGORIES];
  return s;
};
const company = async () => {
  const el = await screen.findByLabelText(/^Company/);
  await fireEvent.input(el, { target: { value: "Acme" } });
};
const main = () => must(document.querySelector("main") ?? undefined);
const tall = () => main().classList.contains("tall");
/** The next macrotask: what was left until after a click has run. */
const later = () => new Promise((r) => setTimeout(r));

describe("Popup, a new status", () => {
  it("is added with the job, and the confirmation shows it in its category's colour", async () => {
    const s = mountPopup(tracker());
    await company();
    await addStatus("Phone screen", "Add Phone screen under Offer");
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    expect(s.rpc).toHaveBeenCalledWith(
      "tracker.insertRow",
      expect.objectContaining({ status: "Phone screen", newUnder: "Offer" }),
    );
    await screen.findByRole("button", { name: "Add another" });
    const pill = must(
      inMain().getByText("Phone screen").closest<HTMLElement>(".sh-pill") ??
        undefined,
    );
    const offer = must(SEED_CATEGORIES.find((c) => c.name === "Offer"));
    expect(pill.style.getPropertyValue("--tone-bg-light")).toBe(
      must(toneFromColour(offer.color)).light.bg,
    );
  });
});

describe("Popup room for the list", () => {
  it("grows while the list is open", async () => {
    mountPopup(tracker());
    await company();
    expect(tall()).toBe(false);
    const box = await openStatus();
    expect(tall()).toBe(true);
    await fireEvent.keyDown(box, { key: "Escape" });
    expect(tall()).toBe(false);
    const css = readFileSync("src/ui/popup/Popup.svelte", "utf8");
    expect(/main\.tall\s*{([^}]*)}/.exec(css)?.[1]).toMatch(
      /min-height:\s*600px/,
    );
  });

  it.each(["Clear", "Add to tracker", "Open board", "Add a note"])(
    "keeps its height until the press on %s is released",
    async (name) => {
      mountPopup(tracker());
      await company();
      const box = await openStatus();
      const button = screen.getByRole("button", { name });
      await fireEvent.pointerDown(button);
      box.blur(); // what the press does to the focus
      button.focus();
      await later();
      expect(statusShown()).toBe("Saved");
      expect(tall()).toBe(true);
      await fireEvent.pointerUp(button);
      await fireEvent.click(button);
      await later();
      expect(tall()).toBe(false);
    },
  );

  it("shrinks when the form goes away with the list open", async () => {
    mountPopup(tracker());
    await company();
    await openStatus();
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await screen.findByRole("button", { name: "Add another" });
    await later();
    expect(tall()).toBe(false);
    expect(document.getElementById("pf-status")).toBeNull();
  });

  it("does not change what the field is", async () => {
    mountPopup(tracker());
    await company();
    expect(screen.getByLabelText("Status")).toBe(statusField());
  });
});
