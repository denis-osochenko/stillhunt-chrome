import { describe, expect, it, vi } from "vitest";
import {
  dateLabels,
  dateMenuPage,
  dateRow,
  RESULTS_URL,
} from "@@/test/helpers/date-menu";
import { must } from "@@/test/helpers/must";
import { findDateMenu } from "./date-menu";
import { addDateOptions, extendDateFilter } from "./date-options";

function open(ticked?: string) {
  const doc = dateMenuPage(ticked);
  const navigate = vi.fn();
  const add = () =>
    addDateOptions(must(findDateMenu(doc, RESULTS_URL)), navigate);
  add();
  return { doc, navigate, add };
}
const input = (doc: Document, label: string) =>
  must(doc.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`));

describe("addDateOptions", () => {
  it("adds 3 and 2 days between the week and the 24 hours", () => {
    expect(dateLabels(open().doc)).toEqual([
      "Past month",
      "Past week",
      "Past 3 days",
      "Past 2 days",
      "Past 24 hours",
    ]);
  });

  it("adds them last when Past 24 hours is ticked and on top", () => {
    expect(dateLabels(open("Past 24 hours").doc)).toEqual([
      "Past 24 hours",
      "Past month",
      "Past week",
      "Past 3 days",
      "Past 2 days",
    ]);
  });

  it("leaves out a choice LinkedIn already shows", () => {
    expect(dateLabels(open("Past 2 days").doc)).toEqual([
      "Past 2 days",
      "Past month",
      "Past week",
      "Past 3 days",
      "Past 24 hours",
    ]);
  });

  it("adds nothing on a second pass", () => {
    const { doc, add } = open();
    add();
    expect(dateLabels(doc)).toHaveLength(5);
  });

  it("looks like a native row, unticked, with its own id", () => {
    const { doc } = open("Past month");
    const row = dateRow(doc, "Past 2 days");
    expect(row.classList.contains("row")).toBe(true);
    expect(input(doc, "Past 2 days").checked).toBe(false);
    expect(row.querySelector("label")?.getAttribute("for")).toBe(
      input(doc, "Past 2 days").id,
    );
    const ids = [...doc.querySelectorAll("input")].map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(row.querySelector("[componentkey]")).toBeNull();
  });

  it("can be reached by assistive tech", () => {
    expect(
      input(open().doc, "Past 2 days").closest("[aria-hidden]"),
    ).toBeNull();
  });

  it.each(["input", "label", "span"])(
    "a click on its %s opens the search once",
    (part) => {
      const { doc, navigate } = open();
      const el = must(
        dateRow(doc, "Past 3 days").querySelector<HTMLElement>(part),
      );
      el.click();
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(navigate.mock.calls[0]?.[0]).toContain("f_TPR=r259200");
      expect(input(doc, "Past 3 days").checked).toBe(true);
    },
  );

  it("keeps its clicks away from the page", () => {
    const { doc } = open();
    const seen = vi.fn();
    doc.body.addEventListener("click", seen);
    input(doc, "Past 2 days").click();
    expect(seen).not.toHaveBeenCalled();
  });
});

describe("extendDateFilter", () => {
  /** A page whose dropdown is not in the document until `openMenu()`. */
  function setup(lang = "en") {
    const doc = dateMenuPage();
    doc.documentElement.setAttribute("lang", lang);
    const popover = must(doc.querySelector("[popover]"));
    const host = must(popover.parentElement);
    popover.remove();
    const go = vi.fn();
    const stop = extendDateFilter(doc, { href: () => RESULTS_URL, go });
    const openMenu = async () => {
      host.append(popover);
      await new Promise((r) => setTimeout(r, 0));
    };
    return { doc, popover, go, stop, openMenu };
  }

  it("fills the dropdown every time it opens", async () => {
    const { doc, popover, openMenu } = setup();
    await openMenu();
    expect(dateLabels(doc)).toHaveLength(5);
    popover.remove();
    await openMenu();
    expect(dateLabels(doc)).toHaveLength(5);
  });

  it("a click goes to the new search", async () => {
    const { doc, go, openMenu } = setup();
    await openMenu();
    input(doc, "Past 2 days").click();
    expect(go).toHaveBeenCalledWith(expect.stringContaining("f_TPR=r172800"));
  });

  it("stopping leaves LinkedIn's own dropdown, now and later", async () => {
    const { doc, popover, stop, openMenu } = setup();
    await openMenu();
    stop();
    const native = ["Past month", "Past week", "Past 24 hours"];
    expect(dateLabels(doc)).toEqual(native);
    popover.remove();
    await openMenu();
    expect(dateLabels(doc)).toEqual(native);
  });

  it("leaves a page in another language alone", async () => {
    const { doc, openMenu } = setup("fr");
    await openMenu();
    expect(dateLabels(doc)).toHaveLength(3);
  });
});
