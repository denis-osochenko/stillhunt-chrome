import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import type { SiteAdapter } from "@/sites/types";
import { linkedinAdapter as real } from "@/sites/linkedin/adapter";
import type { ContractFixture } from "../contracts/site-adapter";
import { parseHTML } from "./dom";
import { must } from "./must";

const theme =
  (dark: boolean): SiteAdapter["theme"] =>
  () => ({
    dark,
    font: "sans-serif",
    secondaryText: "#666666",
  });

/**
 * Lets src/content tests drive the real LinkedIn adapter without content importing src/sites at runtime.
 * `theme()` is fixed (light) because the real one reads the global document, absent in node tests.
 */
export const linkedinAdapter: SiteAdapter = { ...real, theme: theme(false) };

/** The same adapter on a dark page. */
export const darkLinkedinAdapter: SiteAdapter = {
  ...real,
  theme: theme(true),
};

const FIXTURE_DIR = path.resolve(__dirname, "../fixtures/linkedin");

/** Saved results page for a fixture variant (test/fixtures/linkedin/<name>.html). */
function fixtureHtml(name: string): string {
  return fs.readFileSync(path.join(FIXTURE_DIR, `${name}.html`), "utf8");
}

const defaultHtml = fixtureHtml("default");
const cardKey = "job-card-component-ref-";
const ids = [
  ...parseHTML(defaultHtml).querySelectorAll(
    `div[role="button"][componentkey^="${cardKey}"]`,
  ),
].map((e) => must(e.getAttribute("componentkey")).slice(cardKey.length));
const at = (id: string) => ids.indexOf(id);
const url = (id: string) => `https://www.linkedin.com/jobs/view/${id}/`;

/**
 * Every saved LinkedIn page the adapter contract runs on. Adding a fixture means one
 * HTML file in test/fixtures/linkedin/ and one entry here. `samples` indices locate
 * cards in document order; `urls` is adapter-wide and lives in the contract test.
 */
export const LINKEDIN_FIXTURES: {
  name: string;
  html: string;
  cardCount: number;
  samples: ContractFixture["samples"];
}[] = [
  {
    name: "default",
    html: defaultHtml,
    cardCount: 25,
    samples: [
      {
        index: at("4492027424"),
        card: {
          title: "AI Tech Lead",
          company: "ALTEN",
          postedMinutesAgo: 23,
          flags: [],
          jobId: "4492027424",
          url: url("4492027424"),
        },
      },
      {
        index: at("4491197298"),
        card: expect.objectContaining({
          jobId: "4491197298",
          flags: ["viewed"],
        }),
      },
      {
        index: at("4491434337"),
        card: expect.objectContaining({
          jobId: "4491434337",
          flags: ["saved"],
        }),
      },
    ],
  },
];
