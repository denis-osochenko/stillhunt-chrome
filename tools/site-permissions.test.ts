import { describe, expect, it } from "vitest";
import { applySiteOrigins } from "./site-permissions";

const li = ["https://www.linkedin.com/*"];

describe("applySiteOrigins", () => {
  it("moves site origins to optional_host_permissions", () => {
    const m = { host_permissions: ["https://a/*", ...li, ...li] };
    applySiteOrigins(m, li, false);
    expect(m.host_permissions).toEqual(["https://a/*"]);
    expect(m).toHaveProperty("optional_host_permissions", li);
  });
  it("dedupes against existing optional entries", () => {
    const m = { host_permissions: [], optional_host_permissions: [...li] };
    applySiteOrigins(m, li, false);
    expect(m.optional_host_permissions).toEqual(li);
  });
  it("handles a missing host_permissions", () => {
    const m = {};
    applySiteOrigins(m, li, false);
    expect(m).toEqual({ host_permissions: [], optional_host_permissions: li });
  });
  it("with grant keeps origins in host_permissions only", () => {
    const m = {
      host_permissions: ["https://a/*"],
      optional_host_permissions: [...li],
    };
    applySiteOrigins(m, li, true);
    expect(m.host_permissions).toEqual(["https://a/*", ...li]);
    expect(m).not.toHaveProperty("optional_host_permissions");
  });
});
