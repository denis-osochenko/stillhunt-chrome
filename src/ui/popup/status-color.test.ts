import { describe, expect, it } from "vitest";
import { statusColor, statusTone } from "./status-color";

const labels = [
  { label: "Saved", category: "Saved" },
  { label: "Phone", category: " In  progress " },
  { label: "Offer", category: "Offer" },
  { label: "Nope", category: "Closed" },
  { label: "Odd", category: "" },
];

describe("statusColor", () => {
  it("maps categories to their accent", () => {
    expect(statusColor(labels, "Saved")).toBe("#5E7D6E");
    expect(statusColor(labels, "Phone")).toBe("#B7791F");
    expect(statusColor(labels, "Offer")).toBe("#2F855A");
    expect(statusColor(labels, "Nope")).toBe("#718096");
  });
  it("falls back to moss for an uncategorised or unknown label", () => {
    expect(statusColor(labels, "Odd")).toBe("#5E7D6E");
    expect(statusColor(labels, "Missing")).toBe("#5E7D6E");
  });
  it("has no colour for the empty choice", () => {
    expect(statusColor(labels, "")).toBeNull();
  });
});

describe("statusTone", () => {
  it("maps categories to their tone", () => {
    expect(statusTone(labels, "Saved")).toBe("quiet");
    expect(statusTone(labels, "Phone")).toBe("progress");
    expect(statusTone(labels, "Offer")).toBe("offer");
    expect(statusTone(labels, "Nope")).toBe("closed");
  });
  it("falls back to quiet for an uncategorised or unknown label", () => {
    expect(statusTone(labels, "Odd")).toBe("quiet");
    expect(statusTone(labels, "Missing")).toBe("quiet");
  });
  it("has no tone for the empty choice", () => {
    expect(statusTone(labels, "")).toBeNull();
  });
});
