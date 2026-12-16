// @vitest-environment happy-dom
import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { FIXTURE, parseHTML } from "../../../test/helpers/dom";
import { must } from "../../../test/helpers/must";
import { runAdapterContract } from "../../../test/contracts/site-adapter";
import { linkedinAdapter } from "./adapter";

const html = fs.readFileSync(FIXTURE, "utf8");
const ID = "4492027424";
const url = (id: string) => `https://www.linkedin.com/jobs/view/${id}/`;
const ids = [
  ...parseHTML(html).querySelectorAll(
    'div[role="button"][componentkey^="job-card-component-ref-"]',
  ),
].map((e) =>
  must(e.getAttribute("componentkey")).slice("job-card-component-ref-".length),
);
const at = (id: string) => ids.indexOf(id);

runAdapterContract(linkedinAdapter, {
  html,
  cardCount: 25,
  samples: [
    {
      index: at(ID),
      card: {
        title: "AI Tech Lead",
        company: "ALTEN",
        postedMinutesAgo: 23,
        flags: [],
        jobId: ID,
        url: url(ID),
      },
    },
    {
      index: at("4491197298"),
      card: expect.objectContaining({ jobId: "4491197298", flags: ["viewed"] }),
    },
    {
      index: at("4491434337"),
      card: expect.objectContaining({ jobId: "4491434337", flags: ["saved"] }),
    },
  ],
  urls: [
    [`${url(ID)}?trk=abc`, url(ID)],
    ["https://example.com/", null],
  ],
});

describe("linkedin adapter", () => {
  it.each([
    ["", true],
    ["en", true],
    ["en-GB", true],
    ["fr-FR", false],
    ["de", false],
  ])("language %p supported: %p", (lang, ok) => {
    const doc = parseHTML(html);
    doc.documentElement.setAttribute("lang", lang);
    expect(linkedinAdapter.languageSupported(doc)).toBe(ok);
  });

  it("counts children holding a job-card key or a job link", () => {
    const doc = parseHTML(
      '<div id="l"><div><a href="/jobs/view/1/">x</a></div><div componentkey="job-card-x"></div><div>header</div></div>',
    );
    expect(
      linkedinAdapter.countCardCandidates(must(doc.getElementById("l"))),
    ).toBe(2);
  });

  it("reorder puts cards in the given order", () => {
    const doc = parseHTML(html);
    const list = must(linkedinAdapter.findResultsList(doc));
    const cards = linkedinAdapter.findCards(doc);
    must(linkedinAdapter.reorder)(list, [must(cards[1]), must(cards[0])]);
    const order = (c: Element) =>
      Number(
        (must(linkedinAdapter.mountPoints(c, list)).border as HTMLElement).style
          .order,
      );
    expect(order(must(cards[1]))).toBe(1);
    expect(order(must(cards[0]))).toBe(3);
    const kids = [...list.children] as HTMLElement[];
    expect(must(kids[0]).style.order).toBe("0");
    expect(must(kids[kids.length - 1]).style.order).toBe("100000");
  });

  describe("readCard edge cases", () => {
    const card = (inner: string) =>
      must(
        parseHTML(
          `<div role="button" componentkey="job-card-component-ref-7">${inner}</div>`,
        ).querySelector('[role="button"]'),
      );
    const row = (title: string, company: string, extra = "") =>
      card(`<p>${title}</p><p>${company}</p><p>Remote</p>${extra}`);
    const flags = (c: Element) => must(linkedinAdapter.readCard(c)).flags;

    it("reads Applied flag, Verified title fallback and Reposted time", () => {
      const c =
        card(`<p><span>Staff Engineer (Verified job)</span></p><p>Acme</p><p>Remote</p>
        <p><span>Reposted 3 hours ago</span><span aria-hidden="true">3 hours ago</span></p>
        <p>Applied 2 days ago</p><p>Easy Apply</p>`);
      expect(linkedinAdapter.readCard(c)).toMatchObject({
        title: "Staff Engineer",
        company: "Acme",
        flags: ["applied"],
        postedMinutesAgo: 180,
      });
    });
    it('titles and companies starting with "Applied" are not flags', () => {
      expect(flags(row("Applied Scientist Manager", "Acme"))).toEqual([]);
      expect(flags(row("Engineering Manager", "Applied Intuition"))).toEqual(
        [],
      );
      expect(flags(row("EM", "Acme", "<p>Applied</p>"))).toEqual(["applied"]);
      expect(
        flags(row("EM", "Acme", "<p>Applied on company website</p>")),
      ).toEqual(["applied"]);
      expect(flags(row("EM", "Acme", "<p>Applied research team</p>"))).toEqual(
        [],
      );
    });
  });

  describe("theme", () => {
    afterEach(() => {
      document.body.removeAttribute("style");
    });
    it("dark for a dark body background", () => {
      document.body.style.backgroundColor = "rgb(20, 20, 20)";
      document.body.style.fontFamily = "Arial";
      const t = linkedinAdapter.theme();
      expect(t.dark).toBe(true);
      expect(t.font).toContain("Arial");
    });
    it("light for a light background", () => {
      document.body.style.backgroundColor = "rgb(255, 255, 255)";
      expect(linkedinAdapter.theme().dark).toBe(false);
    });
    it("light for transparent or unparsable backgrounds", () => {
      document.body.style.backgroundColor = "rgba(0, 0, 0, 0)";
      expect(linkedinAdapter.theme().dark).toBe(false);
      document.body.style.backgroundColor = "transparent";
      expect(linkedinAdapter.theme().dark).toBe(false);
    });
  });

  it("promoted cards are read like any other card", () => {
    const doc = parseHTML(html);
    const promoted = linkedinAdapter
      .findCards(doc)
      .filter((c) => (c.textContent ?? "").includes("Promoted"));
    expect(promoted).toHaveLength(19);
    for (const el of promoted) {
      const card = must(linkedinAdapter.readCard(el));
      expect(card.company).not.toBe("");
      expect(card.title).not.toBe("");
      expect(card.company).not.toContain("Promoted");
      expect(card.title).not.toContain("Promoted");
      expect(card.flags.map((f): string => f)).not.toContain("Promoted");
    }
  });

  describe("Applied variants", () => {
    const baseCard = must(linkedinAdapter.findCards(parseHTML(html))[0]);

    /** Clone a fixture card, drop its status rows, append one status row. */
    const withStatus = (status: string): HTMLElement => {
      const c = baseCard.cloneNode(true) as HTMLElement;
      [...c.querySelectorAll("p")].slice(2).forEach((p) => p.remove());
      const p = c.ownerDocument.createElement("p");
      p.textContent = status;
      c.appendChild(p);
      return c;
    };

    it.each([
      "Applied",
      "Applied 2 days ago",
      "Applied 3 weeks ago",
      "Applied on company website",
    ])("reads %s as the applied flag", (status) => {
      const card = must(linkedinAdapter.readCard(withStatus(status)));
      expect(card.flags).toEqual(["applied"]);
    });
  });
});
