import { describe, expect, it } from "vitest";
import { BACKEND_TYPES, REQUEST_RULES } from "@/backends/types";
import { MAX_FILE_NAME_LENGTH, MAX_NAME_LENGTH } from "@/config";
import { SETUP_PARTS, setupPartsOf, storageWithStep } from "./setup";

describe("every storage's set-up", () => {
  it.each(BACKEND_TYPES)("%s owns the steps it shows", (type) => {
    const { steps } = SETUP_PARTS[type];
    expect(Object.keys(steps).length).toBeGreaterThan(0);
    for (const step of Object.keys(steps))
      expect(storageWithStep(step as never)).toBe(type);
  });

  it("the cards have different places and names", () => {
    const cards = BACKEND_TYPES.map((t) => SETUP_PARTS[t].card);
    expect(new Set(cards.map((c) => c.order)).size).toBe(cards.length);
    expect(new Set(cards.map((c) => c.id)).size).toBe(cards.length);
  });

  it("starts a file this computer never opened at Create or open", () => {
    expect(setupPartsOf("excel").openHere).toBe("excelChoose");
    expect(setupPartsOf(null).openHere).toBe("storage");
  });

  it("a shared step belongs to no storage", () => {
    for (const step of ["storage", "working", "confirmOpen", "done"] as const)
      expect(storageWithStep(step)).toBeNull();
  });

  it("holds a request for a storage to that storage's limits", () => {
    expect(REQUEST_RULES).toEqual({
      "google-sheets": { nameMax: MAX_NAME_LENGTH, createNeedsFile: false },
      excel: { nameMax: MAX_FILE_NAME_LENGTH, createNeedsFile: true },
    });
  });
});
