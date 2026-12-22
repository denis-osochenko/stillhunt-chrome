import { describe, expect, it } from "vitest";
import { canonicalUrl, searchWithin } from "./url";

const CANON = "https://www.linkedin.com/jobs/view/123456/";

describe("canonicalUrl", () => {
  it.each([
    "https://www.linkedin.com/jobs/view/123456/",
    "https://www.linkedin.com/jobs/view/some-title-at-acme-123456",
    "https://linkedin.com/jobs/view/123456/",
    "https://uk.linkedin.com/jobs/view/123456/?trk=x",
    "https://www.linkedin.com/jobs/search/?currentJobId=123456",
  ])("normalises %s", (input) => {
    expect(canonicalUrl(input)).toBe(CANON);
  });

  it.each([
    "https://evil-linkedin.com/jobs/view/123456/",
    "https://linkedin.com.evil.io/jobs/view/123456/",
    "https://www.linkedin.com.evil.io/jobs/view/123456/",
    "not a url",
    "https://www.linkedin.com/in/someone/",
    "https://uk.linkedin.com/jobs/view/abc/",
  ])("rejects %s", (input) => {
    expect(canonicalUrl(input)).toBeNull();
  });
});

describe("searchWithin", () => {
  const RESULTS = "https://www.linkedin.com/jobs/search-results/";

  it.each([
    [2, "r172800"],
    [3, "r259200"],
  ])("%d days is f_TPR=%s", (days, value) => {
    const url = new URL(searchWithin(`${RESULTS}?keywords=cto`, days) ?? "");
    expect(url.searchParams.get("f_TPR")).toBe(value);
  });

  it("replaces the current window and keeps every other filter", () => {
    const from = `${RESULTS}?keywords=C%2B%2B%20%26%20Go&geoId=1&f_TPR=r86400&f_WT=2`;
    const url = new URL(searchWithin(from, 2) ?? "");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      keywords: "C++ & Go",
      geoId: "1",
      f_TPR: "r172800",
      f_WT: "2",
    });
    expect(url.origin + url.pathname).toBe(RESULTS);
  });

  it("drops the open job and the page number", () => {
    const from = `${RESULTS}?currentJobId=5&start=25&keywords=cto`;
    const url = new URL(searchWithin(from, 3) ?? "");
    expect([...url.searchParams.keys()]).toEqual(["keywords", "f_TPR"]);
  });

  it.each([
    "https://www.linkedin.com/jobs/search/?keywords=cto",
    "https://www.linkedin.com/feed/",
    "https://evil-linkedin.com/jobs/search-results/",
    "not a url",
  ])("is null for %s", (href) => {
    expect(searchWithin(href, 2)).toBeNull();
  });
});
