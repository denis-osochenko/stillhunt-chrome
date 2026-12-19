import { describe, expect, it } from "vitest";
import {
  DEV_PICKER_URL,
  PROD_PICKER_URL,
  resolvePickerUrl,
} from "./picker-url";

describe("resolvePickerUrl", () => {
  it("keeps the localhost default for dev", () => {
    expect(resolvePickerUrl(undefined, "serve")).toBe(DEV_PICKER_URL);
    expect(resolvePickerUrl("  ", "serve")).toBe(DEV_PICKER_URL);
  });

  it("lets dev override the URL, including with http", () => {
    expect(resolvePickerUrl("http://localhost:9000/", "serve")).toBe(
      "http://localhost:9000/",
    );
  });

  it("accepts an https URL in a production build", () => {
    expect(resolvePickerUrl(" https://picker.example.com/p/ ", "build")).toBe(
      "https://picker.example.com/p/",
    );
  });

  it("defaults to the published page in a build when unset or blank", () => {
    expect(resolvePickerUrl(undefined, "build")).toBe(PROD_PICKER_URL);
    expect(resolvePickerUrl("  ", "build")).toBe(PROD_PICKER_URL);
    expect(PROD_PICKER_URL).toMatch(/^https:\/\//);
  });

  it("rejects http and non-URLs in a production build", () => {
    expect(() => resolvePickerUrl(DEV_PICKER_URL, "build")).toThrow(
      "must be https",
    );
    expect(() => resolvePickerUrl("picker.example.com", "build")).toThrow(
      "not a valid URL",
    );
    expect(() => resolvePickerUrl("javascript:alert(1)", "build")).toThrow(
      "must be https",
    );
  });
});
