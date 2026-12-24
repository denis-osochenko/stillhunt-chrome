import { describe, expect, it } from "vitest";
import { jobKey, shortHash, twinKey, fold, normalize, rowKey } from "./keys";

describe("fold", () => {
  it("trims, collapses inner whitespace, lowercases, applies NFKC", () => {
    expect(fold("  Phone \t  Screen\u00A0 ")).toBe("phone screen");
    expect(fold("ＡＢＣ")).toBe("abc");
    expect(fold("a\t\t\tb")).toBe("a b");
    expect(fold("a\n\n\r\nb")).toBe("a b");
    expect(fold("\t\n")).toBe("");
    expect(fold(null)).toBe("");
    expect(fold(undefined)).toBe("");
    expect(fold(5)).toBe("5");
  });
  it("ignores zero-width characters and soft hyphens", () => {
    expect(fold("Sta\u200Btus")).toBe("status");
    expect(fold("Ph\u00ADone")).toBe("phone");
  });
});

describe("keys", () => {
  it("normalize keeps v1 semantics", () => {
    expect(normalize(null)).toBe("");
    expect(normalize(undefined)).toBe("");
    expect(normalize("  Acme\u00A0 Corp\r\n Inc. ")).toBe("acme corp inc.");
    expect(normalize(5)).toBe("5");
    expect(normalize("a\u00A0b")).toBe("a b");
    expect(normalize("\u00A0")).toBe("");
  });
  it("rowKey joins with NUL", () => {
    expect(rowKey(" Acme ", "Dev")).toBe("acme\u0000dev");
  });
  it("composed and decomposed é give the same key", () => {
    expect(normalize("Café")).toBe(normalize("Café"));
    expect(rowKey("Café", "Dev")).toBe(rowKey("Café", "Dev"));
  });
  it("full-width ＡＢＣ equals abc", () => {
    expect(normalize("ＡＢＣ")).toBe(normalize("abc"));
  });
  it("zero-width and soft-hyphen characters are ignored", () => {
    expect(normalize("Acme​Corp")).toBe(normalize("AcmeCorp"));
    expect(normalize("Ac­me")).toBe(normalize("Acme"));
    expect(normalize("﻿Acme")).toBe(normalize("Acme"));
    expect(normalize("A‌‍⁠cme")).toBe(normalize("Acme"));
  });
  it("punctuation still counts", () => {
    expect(normalize("C++")).not.toBe(normalize("C"));
  });
});

describe("keys of rows with the same company and title", () => {
  it("differ by their mark and name the same job", () => {
    const key = rowKey("Acme", "");
    expect(twinKey(key, "a")).not.toBe(twinKey(key, "b"));
    expect(jobKey(twinKey(key, "a"))).toBe(key);
    expect(jobKey(key)).toBe(key);
  });
  it("shortHash is FNV-1a", () => {
    expect(shortHash("")).toBe("811c9dc5");
    expect(shortHash("a")).toBe("e40c292c");
  });
});
