import { describe, expect, it, vi } from "vitest";
import { linkedinAdapter } from "@@/test/helpers/linkedin";
import {
  dateLabels,
  dateMenuPage,
  dateRow,
  RESULTS_URL,
} from "@@/test/helpers/date-menu";
import { must } from "@@/test/helpers/must";
import { addDateOptions, removeDateOptions } from "./date-options";

function open(ticked?: string) {
  const doc = dateMenuPage(ticked);
  const navigate = vi.fn();
  const add = () =>
    addDateOptions(
      must(linkedinAdapter.dateMenu?.(doc, RESULTS_URL)),
      navigate,
    );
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

it("removeDateOptions leaves LinkedIn's own dropdown", () => {
  const { doc } = open();
  removeDateOptions(doc);
  expect(dateLabels(doc)).toEqual(["Past month", "Past week", "Past 24 hours"]);
});
