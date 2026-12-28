import { expect, it } from "vitest";
import {
  removeLabel,
  removed,
  restored,
  saved,
  valueLabel,
} from "./detail-text";

it("words the outcome lines", () => {
  expect(saved("GitHub")).toBe("GitHub saved.");
  expect(removed("GitHub")).toBe("GitHub removed.");
  expect(restored("GitHub")).toBe("GitHub restored.");
});

it("names the Value field after the saved name", () => {
  expect(valueLabel(null)).toBe("Value");
  expect(valueLabel("GitHub")).toBe("GitHub value");
});

it("names the remove button after the detail", () => {
  expect(removeLabel("GitHub")).toBe("Remove GitHub");
  expect(removeLabel("")).toBe("Remove new detail");
});
