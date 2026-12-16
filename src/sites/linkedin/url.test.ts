import { describe, expect, it } from "vitest";
import { canonicalUrl } from "./url";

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
