import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { FIXTURE, parseHTML } from "../test/helpers/dom";
import { extractResults } from "./extract-fixture";

describe("extractResults", () => {
  const html = fs
    .readFileSync(FIXTURE, "utf8")
    .replace("<img ", '<img src="https://media.example/photo.png" ')
    .replace(/<svg([^>]*)>/, '<svg$1><path d="M1 2L3 4"></path>');
  const wrapped = `<html><body><nav>private messaging</nav>${html}<aside>other</aside></body></html>`;
  expect(html).toContain("media.example");
  expect(html).toContain("M1 2L3 4");
  const out = extractResults(wrapped);

  it("keeps the results container and all cards", () => {
    expect(out).toContain('data-testid="lazy-column"');
    expect(
      parseHTML(out).querySelectorAll(
        'div[role="button"][componentkey^="job-card-component-ref-"]',
      ),
    ).toHaveLength(25);
  });
  it("drops everything outside the results column, image sources and svg contents", () => {
    expect(out).not.toContain("private messaging");
    expect(out).not.toContain("media.example");
    expect(out).not.toContain("M1 2L3 4");
  });
  it("throws when there is no results column", () => {
    expect(() => extractResults("<html><body></body></html>")).toThrow(
      "Results column not found",
    );
  });
});
