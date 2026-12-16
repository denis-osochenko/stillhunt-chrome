import { expect, it } from "vitest";
import { adapterFor } from "./registry";
import { linkedinAdapter } from "./linkedin/adapter";

it("adapterFor matches by host", () => {
  expect(adapterFor({ hostname: "www.linkedin.com", href: "" })).toBe(
    linkedinAdapter,
  );
  expect(adapterFor({ hostname: "notwww.linkedin.com", href: "" })).toBeNull();
});
