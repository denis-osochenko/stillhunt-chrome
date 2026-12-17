import { describe, expect, it } from "vitest";
import { categoryTone } from "./category-tone";

describe("categoryTone", () => {
  it("maps the accent categories, case-insensitively", () => {
    expect(categoryTone("In progress")).toBe("progress");
    expect(categoryTone("OFFER")).toBe("offer");
    expect(categoryTone("closed")).toBe("closed");
  });
  it("is quiet for any other category or none", () => {
    expect(categoryTone("Saved")).toBe("quiet");
    expect(categoryTone("")).toBe("quiet");
  });
});
