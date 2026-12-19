import { expect, it } from "vitest";
import { must } from "../../test/helpers/must";
import {
  darkLinkedinAdapter as darkAdapter,
  linkedinAdapter as adapter,
} from "../../test/helpers/linkedin";
import { loadFixture, parseHTML } from "../../test/helpers/dom";
import type { TrackerRow } from "../tracker/types";
import { buildIndex } from "./classify";
import { pillKey, pillText } from "./ui";
import { toneFromColour, toneKey } from "../tracker/tone";
import { createMemory, decorate, MAX_AGES } from "./decorate";

const rows: TrackerRow[] = [
  {
    ref: { key: "k", rowNumber: 2 },
    company: "ALTEN",
    title: "Other role",
    status: ["Applied"],
    addedOn: "2026-11-01",
    extra: {},
  },
];
const ALTEN_ID = "4492027424";
const list = (doc = loadFixture()) => must(adapter.findResultsList(doc));
const cardOf = (c: Element, id: string) =>
  must(
    adapter
      .findCards(c.ownerDocument)
      .find((x) => must(adapter.readCard(x)).jobId === id),
  );
const orderOf = (card: Element) =>
  Number(
    (
      must(adapter.mountPoints(card, list(card.ownerDocument)))
        .border as HTMLElement
    ).style.order,
  );

it("decorate classifies, highlights and orders the fixture", () => {
  const c = list();
  const stats = decorate(adapter, c, buildIndex(rows), createMemory(), 0);
  expect(stats).toEqual({
    cards: 25,
    strong: 8,
    light: 1,
    fresh: 10,
    unrecognized: false,
  });
  expect(c.classList.contains("sh-container")).toBe(true);
  const alten = cardOf(c, ALTEN_ID);
  const { border } = must(adapter.mountPoints(alten, c));
  expect(alten.classList.contains("sh-dim-light")).toBe(true);
  expect(border.classList.contains("sh-fresh")).toBe(false); // dim wins
  const pill = must(border.querySelector(".sh-reason"));
  expect(pillText(pill)).toBe('Company in tracker: "Other role" (Applied)');
  expect(pill.textContent).toBe("");
  expect(pill.classList.contains("sh-reason-light")).toBe(true);
  expect(pill.previousElementSibling).toBe(alten);
  expect(orderOf(alten)).toBe(1); // newest card first
});

it("decorating twice yields current classes and one pill per card", () => {
  const c = list();
  decorate(adapter, c, buildIndex(rows), createMemory(), 0);
  decorate(adapter, c, buildIndex([]), createMemory(), 0);
  const alten = cardOf(c, ALTEN_ID);
  expect(c.querySelectorAll(".sh-reason").length).toBe(8); // only flag reasons remain
  expect(alten.classList.contains("sh-dim-light")).toBe(false);
  expect(
    must(adapter.mountPoints(alten, c)).border.classList.contains("sh-fresh"),
  ).toBe(true);
  expect(
    must(adapter.mountPoints(alten, c)).border.querySelector(".sh-reason"),
  ).toBeNull();
});

it("re-running decorate with the same input leaves innerHTML unchanged", () => {
  const c = list();
  const index = buildIndex(rows);
  const memory = createMemory();
  decorate(adapter, c, index, memory, 0);
  const before = c.innerHTML;
  decorate(adapter, c, index, memory, 0);
  expect(c.innerHTML).toBe(before);
});

it("a card that turns Viewed keeps its remembered time position", () => {
  const c = list();
  const memory = createMemory();
  decorate(adapter, c, buildIndex([]), memory, 0);
  const alten = cardOf(c, ALTEN_ID);
  expect(orderOf(alten)).toBe(1);
  // LinkedIn replaces "Posted 23 minutes ago" with "Viewed" after a click.
  const timeP = must(
    [...alten.querySelectorAll("p")].find((p) =>
      must(p.textContent).includes("Posted"),
    ),
  );
  timeP.textContent = "Viewed";
  decorate(adapter, c, buildIndex([]), memory, 0);
  expect(orderOf(alten)).toBe(1);
  expect(alten.classList.contains("sh-dim-strong")).toBe(true);
});

it("clicking a card later does not move it past cards of the same shown age", () => {
  const c = list();
  const memory = createMemory();
  decorate(adapter, c, buildIndex([]), memory, 0);
  const twoHours = adapter
    .findCards(c.ownerDocument)
    .filter((x) => x.textContent?.includes("Posted 2 hours ago"));
  expect(twoHours).toHaveLength(2);
  const [first, second] = [must(twoHours[0]), must(twoHours[1])];
  const before: [number, number] = [orderOf(first), orderOf(second)];
  expect(before[0]).toBeLessThan(before[1]);
  const timeP = must(
    [...first.querySelectorAll("p")].find((p) =>
      must(p.textContent).includes("Posted"),
    ),
  );
  timeP.textContent = "Viewed";
  decorate(adapter, c, buildIndex([]), memory, 5 * 60000); // clicked 5 minutes later
  expect([orderOf(first), orderOf(second)]).toEqual(before);
});

it("reports unrecognized when the list has children but no card is read", () => {
  const doc = parseHTML('<div id="l"><div>a</div></div>');
  const el = must(doc.getElementById("l"));
  const fake = {
    ...adapter,
    findCards: () => [must(el.firstElementChild)],
    readCard: () => null,
  };
  expect(decorate(fake, el, buildIndex([]), createMemory(), 0)).toEqual({
    cards: 0,
    strong: 0,
    light: 0,
    fresh: 0,
    unrecognized: true,
  });
  const empty = must(parseHTML('<div id="l"></div>').getElementById("l"));
  expect(
    decorate(
      { ...adapter, findCards: () => [] },
      empty,
      buildIndex([]),
      createMemory(),
      0,
    ).unrecognized,
  ).toBe(false);
});

it("falls back to a company+title key for age memory when jobId is absent", () => {
  const doc = parseHTML('<div id="l"><div id="c">x</div></div>');
  const el = must(doc.getElementById("l"));
  const c = must(doc.getElementById("c"));
  let age: number | null = 30;
  const fake = {
    ...adapter,
    findCards: () => [c],
    readCard: () => ({
      company: "Co",
      title: "T",
      postedMinutesAgo: age,
      flags: [],
    }),
    mountPoints: () => ({ reasonAfter: c, border: c }),
    reorder: undefined,
  };
  const memory = createMemory();
  decorate(fake, el, buildIndex([]), memory, 0);
  age = null;
  expect(decorate(fake, el, buildIndex([]), memory, 0).fresh).toBe(1);
  expect(memory.ages.size).toBe(1);
});

const mutationsOf = (doc: Document, fn: () => void): number => {
  const win = must(doc.defaultView);
  const seen: unknown[] = [];
  const observer = new win.MutationObserver(() => {});
  observer.observe(doc.body, {
    attributes: true,
    childList: true,
    subtree: true,
    characterData: true,
  });
  fn();
  seen.push(...observer.takeRecords());
  observer.disconnect();
  return seen.length;
};

it("a second pass over unchanged cards makes no DOM mutation", () => {
  const c = list();
  const memory = createMemory();
  const index = buildIndex(rows);
  decorate(adapter, c, index, memory, 0);
  expect(
    mutationsOf(c.ownerDocument, () => decorate(adapter, c, index, memory, 0)),
  ).toBe(0);
});

it("a changed reason updates the pill in place", () => {
  const c = list();
  const memory = createMemory();
  decorate(adapter, c, buildIndex(rows), memory, 0);
  const alten = cardOf(c, ALTEN_ID);
  const pill = must(adapter.mountPoints(alten, c)).border.querySelector(
    ".sh-reason",
  );
  const next = buildIndex([{ ...must(rows[0]), title: "Renamed" }]);
  decorate(adapter, c, next, memory, 0);
  const after = must(adapter.mountPoints(alten, c)).border.querySelectorAll(
    ".sh-reason",
  );
  expect(after).toHaveLength(1);
  expect(after[0]).toBe(pill);
  expect(pillText(must(after[0]))).toBe(
    'Company in tracker: "Renamed" (Applied)',
  );
});

it("a tone-only change re-renders the chip in place", () => {
  const c = list();
  const memory = createMemory();
  const index = buildIndex(rows);
  const green = must(toneFromColour("#2e7d32"));
  const red = must(toneFromColour("#c62828"));
  const key = toneKey("Applied");
  decorate(adapter, c, index, memory, 0, true, 720, { [key]: green });
  const alten = cardOf(c, ALTEN_ID);
  const pill = must(
    must(adapter.mountPoints(alten, c)).border.querySelector(".sh-reason"),
  );
  const before = pillKey(pill);
  const text = pillText(pill);
  decorate(adapter, c, index, memory, 0, true, 720, { [key]: green });
  expect(pillKey(pill)).toBe(before); // unchanged: nothing rewritten
  decorate(adapter, c, index, memory, 0, true, 720, { [key]: red });
  const after = must(adapter.mountPoints(alten, c)).border.querySelectorAll(
    ".sh-reason",
  );
  expect(after).toHaveLength(1);
  expect(after[0]).toBe(pill);
  expect(pillText(pill)).toBe(text); // same sentence, new tint
  expect(pillKey(pill)).not.toBe(before);
});

it("a card first seen at 11 h is not fresh 2 h later", () => {
  const doc = parseHTML('<div id="l"><div id="c">x</div></div>');
  const el = must(doc.getElementById("l"));
  const c = must(doc.getElementById("c"));
  let age: number | null = 660;
  const fake = {
    ...adapter,
    findCards: () => [c],
    readCard: () => ({
      company: "Co",
      title: "T",
      jobId: "1",
      postedMinutesAgo: age,
      flags: [],
    }),
    mountPoints: () => ({ reasonAfter: c, border: c }),
    reorder: undefined,
  };
  const memory = createMemory();
  expect(decorate(fake, el, buildIndex([]), memory, 0).fresh).toBe(1);
  age = null;
  expect(decorate(fake, el, buildIndex([]), memory, 30 * 60000).fresh).toBe(1);
  expect(decorate(fake, el, buildIndex([]), memory, 120 * 60000).fresh).toBe(0);
  expect(c.classList.contains("sh-fresh")).toBe(false);
});

it("the age memory holds at most 2000 jobs", () => {
  const doc = parseHTML('<div id="l"><div id="c">x</div></div>');
  const el = must(doc.getElementById("l"));
  const c = must(doc.getElementById("c"));
  let id = 0;
  const fake = {
    ...adapter,
    findCards: () => [c],
    readCard: () => ({
      company: "Co",
      title: "T",
      jobId: String(id),
      postedMinutesAgo: 5,
      flags: [],
    }),
    mountPoints: () => ({ reasonAfter: c, border: c }),
    reorder: undefined,
  };
  const memory = createMemory();
  for (id = 0; id < MAX_AGES + 10; id++)
    decorate(fake, el, buildIndex([]), memory, id);
  expect(memory.ages.size).toBe(MAX_AGES);
  expect(memory.ages.has("0")).toBe(false);
  expect(memory.ages.has(String(MAX_AGES + 9))).toBe(true);
});

it("no reason text is in the list's light DOM", () => {
  const c = list();
  decorate(adapter, c, buildIndex(rows), createMemory(), 0);
  expect(c.querySelectorAll(".sh-reason").length).toBeGreaterThan(0);
  expect(c.textContent).not.toContain("Company in tracker");
  expect(c.innerHTML).not.toContain("Company in tracker");
  expect(c.textContent).not.toContain("In tracker");
});

it("a dark page sets data-sh-theme on pills and sh-dark on the list", () => {
  const c = list();
  const memory = createMemory();
  decorate(darkAdapter, c, buildIndex(rows), memory, 0);
  const pills = [...c.querySelectorAll(".sh-reason")];
  expect(pills.length).toBeGreaterThan(0);
  expect(c.classList.contains("sh-dark")).toBe(true);
  for (const p of pills) expect(p.getAttribute("data-sh-theme")).toBe("dark");
  // theme switches in place on the next run
  decorate(adapter, c, buildIndex(rows), memory, 0);
  expect(c.classList.contains("sh-dark")).toBe(false);
  for (const p of c.querySelectorAll(".sh-reason"))
    expect(p.hasAttribute("data-sh-theme")).toBe(false);
});

it("with marks off only tracker matches are decorated, no flags, freshness or order", () => {
  const c = list();
  const stats = decorate(
    adapter,
    c,
    buildIndex(rows),
    createMemory(),
    0,
    false,
  );
  expect(stats).toMatchObject({ strong: 0, light: 1, fresh: 0 });
  expect(cardOf(c, ALTEN_ID).classList.contains("sh-dim-light")).toBe(true);
  expect(c.querySelectorAll(".sh-reason")).toHaveLength(1);
  expect(
    [...c.querySelectorAll<HTMLElement>("[style]")].filter(
      (e) => e.style.order !== "",
    ),
  ).toHaveLength(0);
});

it("decorate takes the fresh window as the last parameter", () => {
  const c = list();
  decorate(adapter, c, buildIndex([]), createMemory(), 0, true, 60);
  expect(cardOf(c, "4492011539").classList.contains("sh-fresh")).toBe(false);
  const { border } = must(adapter.mountPoints(cardOf(c, "4492011539"), c));
  expect(border.classList.contains("sh-fresh")).toBe(false); // 120 min old
  const young = must(adapter.mountPoints(cardOf(c, "4492027424"), c)).border;
  expect(young.classList.contains("sh-fresh")).toBe(true); // 23 min old
});
