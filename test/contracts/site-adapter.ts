import { describe, expect, it } from "vitest";
import { must } from "../helpers/must";
import { JOB_FLAGS, type JobCard, type SiteAdapter } from "@/sites/types";

export interface ContractFixture {
  html: string;
  cardCount: number;
  samples: Array<{ index: number; card: JobCard }>;
  urls: Array<[input: string, canonical: string | null]>;
}

function parse(html: string): Document {
  const doc = document.implementation.createHTMLDocument("");
  doc.documentElement.innerHTML = html;
  return doc;
}

export function runAdapterContract(
  adapter: SiteAdapter,
  fixture: ContractFixture,
): void {
  describe(`adapter contract: ${adapter.id}`, () => {
    it("finds the list and every card", () => {
      const doc = parse(fixture.html);
      expect(adapter.findResultsList(doc)).not.toBeNull();
      expect(adapter.findCards(doc)).toHaveLength(fixture.cardCount);
    });

    it("reads the sample cards", () => {
      const cards = adapter.findCards(parse(fixture.html));
      for (const { index, card } of fixture.samples) {
        expect(adapter.readCard(must(cards[index]))).toEqual(card);
      }
    });

    it("the fixture has candidates and its language is supported", () => {
      const doc = parse(fixture.html);
      const list = must(adapter.findResultsList(doc));
      expect(adapter.countCardCandidates(list)).toBeGreaterThanOrEqual(
        fixture.cardCount,
      );
      expect(adapter.languageSupported(doc)).toBe(true);
    });

    it("every flag a card carries is in JOB_FLAGS", () => {
      for (const el of adapter.findCards(parse(fixture.html)))
        for (const f of adapter.readCard(el)?.flags ?? [])
          expect(JOB_FLAGS).toContain(f);
    });

    it("canonicalizes urls", () => {
      for (const [input, canonical] of fixture.urls)
        expect(adapter.canonicalUrl(input)).toBe(canonical);
    });

    it("mounts inside the list", () => {
      const doc = parse(fixture.html);
      const list = must(adapter.findResultsList(doc));
      for (const card of adapter.findCards(doc)) {
        const m = must(adapter.mountPoints(card, list));
        expect(list.contains(m.reasonAfter)).toBe(true);
        expect(list.contains(m.border)).toBe(true);
      }
    });

    it("reorder is idempotent", () => {
      if (!adapter.reorder) return;
      const doc = parse(fixture.html);
      const list = must(adapter.findResultsList(doc));
      const order = [...adapter.findCards(doc)].reverse();
      adapter.reorder(list, order);
      const once = list.innerHTML;
      adapter.reorder(list, order);
      expect(list.innerHTML).toBe(once);
    });

    it("resetOrder restores document order", () => {
      if (!adapter.reorder) return;
      expect(adapter.resetOrder).toBeDefined();
      if (!adapter.resetOrder) return;
      const doc = parse(fixture.html);
      const list = must(adapter.findResultsList(doc));
      const before = list.innerHTML;
      adapter.reorder(list, [...adapter.findCards(doc)].reverse());
      adapter.resetOrder(list);
      expect(list.innerHTML).toBe(before);
    });

    it("readCard returns null for a non-card element", () => {
      const doc = parse(fixture.html);
      expect(adapter.readCard(must(adapter.findResultsList(doc)))).toBeNull();
      expect(adapter.readCard(doc.body)).toBeNull();
    });
  });
}
