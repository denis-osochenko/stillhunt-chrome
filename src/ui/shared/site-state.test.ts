import { describe, expect, it } from "vitest";
import type { SiteView, SiteViewInput } from "./site-state";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { excelSnapshot } from "@@/test/helpers/excel-snapshot";
import { nudgeSite, siteView } from "./site-state";

interface Case {
  title: string;
  input: SiteViewInput;
  expected: SiteView;
}

/**
 * Every sheet × granted × notHere × readOnly combination (3 × 2 × 2 × 2 = 24)
 * with the expected view written out from the PRD §6/§9 rules by hand.
 */
const cases: Case[] = [
  // sheet: On
  {
    title: "On, granted, here, writable",
    input: { sheet: "On", granted: true, notHere: false, readOnly: false },
    expected: { switchOn: true, line: null, nudge: false },
  },
  {
    title: "On, granted, dismissed, writable",
    input: { sheet: "On", granted: true, notHere: true, readOnly: false },
    expected: { switchOn: true, line: null, nudge: false },
  },
  {
    title: "On, granted, here, view-only",
    input: { sheet: "On", granted: true, notHere: false, readOnly: true },
    expected: { switchOn: true, line: "viewOnly", nudge: false },
  },
  {
    title: "On, granted, dismissed, view-only",
    input: { sheet: "On", granted: true, notHere: true, readOnly: true },
    expected: { switchOn: true, line: "viewOnly", nudge: false },
  },
  {
    title: "On, no access, here, writable",
    input: { sheet: "On", granted: false, notHere: false, readOnly: false },
    expected: { switchOn: false, line: "notAllowed", nudge: true },
  },
  {
    title: "On, no access, dismissed, writable",
    input: { sheet: "On", granted: false, notHere: true, readOnly: false },
    expected: { switchOn: false, line: "notAllowed", nudge: false },
  },
  {
    title: "On, no access, here, view-only",
    input: { sheet: "On", granted: false, notHere: false, readOnly: true },
    expected: { switchOn: false, line: "viewOnly", nudge: false },
  },
  {
    title: "On, no access, dismissed, view-only",
    input: { sheet: "On", granted: false, notHere: true, readOnly: true },
    expected: { switchOn: false, line: "viewOnly", nudge: false },
  },
  // sheet: Off
  {
    title: "Off, granted, here, writable",
    input: { sheet: "Off", granted: true, notHere: false, readOnly: false },
    expected: { switchOn: true, line: null, nudge: false },
  },
  {
    title: "Off, granted, dismissed, writable",
    input: { sheet: "Off", granted: true, notHere: true, readOnly: false },
    expected: { switchOn: true, line: null, nudge: false },
  },
  {
    title: "Off, granted, here, view-only",
    input: { sheet: "Off", granted: true, notHere: false, readOnly: true },
    expected: { switchOn: true, line: "viewOnly", nudge: false },
  },
  {
    title: "Off, granted, dismissed, view-only",
    input: { sheet: "Off", granted: true, notHere: true, readOnly: true },
    expected: { switchOn: true, line: "viewOnly", nudge: false },
  },
  {
    title: "Off, no access, here, writable",
    input: { sheet: "Off", granted: false, notHere: false, readOnly: false },
    expected: { switchOn: false, line: null, nudge: false },
  },
  {
    title: "Off, no access, dismissed, writable",
    input: { sheet: "Off", granted: false, notHere: true, readOnly: false },
    expected: { switchOn: false, line: null, nudge: false },
  },
  {
    title: "Off, no access, here, view-only",
    input: { sheet: "Off", granted: false, notHere: false, readOnly: true },
    expected: { switchOn: false, line: "viewOnly", nudge: false },
  },
  {
    title: "Off, no access, dismissed, view-only",
    input: { sheet: "Off", granted: false, notHere: true, readOnly: true },
    expected: { switchOn: false, line: "viewOnly", nudge: false },
  },
  // sheet: null (no row yet)
  {
    title: "no row, granted, here, writable",
    input: { sheet: null, granted: true, notHere: false, readOnly: false },
    expected: { switchOn: true, line: null, nudge: false },
  },
  {
    title: "no row, granted, dismissed, writable",
    input: { sheet: null, granted: true, notHere: true, readOnly: false },
    expected: { switchOn: true, line: null, nudge: false },
  },
  {
    title: "no row, granted, here, view-only",
    input: { sheet: null, granted: true, notHere: false, readOnly: true },
    expected: { switchOn: true, line: "viewOnly", nudge: false },
  },
  {
    title: "no row, granted, dismissed, view-only",
    input: { sheet: null, granted: true, notHere: true, readOnly: true },
    expected: { switchOn: true, line: "viewOnly", nudge: false },
  },
  {
    title: "no row, no access, here, writable",
    input: { sheet: null, granted: false, notHere: false, readOnly: false },
    expected: { switchOn: false, line: null, nudge: false },
  },
  {
    title: "no row, no access, dismissed, writable",
    input: { sheet: null, granted: false, notHere: true, readOnly: false },
    expected: { switchOn: false, line: null, nudge: false },
  },
  {
    title: "no row, no access, here, view-only",
    input: { sheet: null, granted: false, notHere: false, readOnly: true },
    expected: { switchOn: false, line: "viewOnly", nudge: false },
  },
  {
    title: "no row, no access, dismissed, view-only",
    input: { sheet: null, granted: false, notHere: true, readOnly: true },
    expected: { switchOn: false, line: "viewOnly", nudge: false },
  },
];

describe("siteView", () => {
  it.each(cases)("$title", ({ input, expected }) => {
    expect(siteView(input)).toEqual(expected);
  });

  it("sheet On, not granted, not dismissed → nudge and notAllowed line", () => {
    expect(
      siteView({
        sheet: "On",
        granted: false,
        notHere: false,
        readOnly: false,
      }),
    ).toEqual({ switchOn: false, line: "notAllowed", nudge: true });
  });

  it("Not here hides the nudge but keeps the line", () => {
    expect(
      siteView({ sheet: "On", granted: false, notHere: true, readOnly: false }),
    ).toEqual({ switchOn: false, line: "notAllowed", nudge: false });
  });

  it("view-only shows the viewOnly line and never nudges", () => {
    expect(
      siteView({ sheet: "On", granted: false, notHere: false, readOnly: true }),
    ).toEqual({ switchOn: false, line: "viewOnly", nudge: false });
    expect(
      siteView({ sheet: "On", granted: true, notHere: false, readOnly: true }),
    ).toEqual({ switchOn: true, line: "viewOnly", nudge: false });
  });
});

describe("nudgeSite", () => {
  const snap = (
    linkedinPages: string | undefined,
    readOnly = false,
    schema = true,
  ): TrackerSnapshot =>
    ({
      schema: schema
        ? { settings: linkedinPages === undefined ? {} : { linkedinPages } }
        : null,
      readOnly,
    }) as unknown as TrackerSnapshot;

  it("is the site that is on, not granted, not dismissed", () => {
    expect(nudgeSite(snap("On"), {}, {})?.id).toBe("linkedin");
  });
  it("is null without a snapshot or schema", () => {
    expect(nudgeSite(null, {}, {})).toBeNull();
    expect(nudgeSite(snap("On", false, false), {}, {})).toBeNull();
  });
  it("is null when off, unset, granted, dismissed or view-only", () => {
    expect(nudgeSite(snap("Off"), {}, {})).toBeNull();
    expect(nudgeSite(snap(undefined), {}, {})).toBeNull();
    expect(nudgeSite(snap("On"), { linkedin: true }, {})).toBeNull();
    expect(
      nudgeSite(snap("On"), {}, { linkedin: { seen: "On", notHere: true } }),
    ).toBeNull();
    expect(nudgeSite(snap("On", true), {}, {})).toBeNull();
  });
});

it("offers no site while the tracker file can't be used", () => {
  const schema = { settings: { linkedinPages: "On" } } as never;
  expect(nudgeSite(excelSnapshot(undefined, { schema }), {}, {})?.id).toBe(
    "linkedin",
  );
  const broken = excelSnapshot(["FileAccess"], { schema });
  expect(nudgeSite(broken, {}, {})).toBeNull();
});
