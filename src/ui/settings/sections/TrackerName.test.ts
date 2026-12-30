// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, expect, it } from "vitest";
import { settingsSnap } from "@@/test/helpers/settings";
import TrackerName from "./TrackerName.svelte";

afterEach(cleanup);
const text = () => document.body.textContent?.replace(/\s+/g, " ").trim();

it("an Excel tracker: the full file name as text, cut names by tooltip, and the type", () => {
  const name = "Job tracker 2026-12.xlsx";
  render(TrackerName, {
    props: {
      snapshot: settingsSnap({ backend: "excel", source: { id: "f", name } }),
    },
  });
  expect(text()).toBe(`${name} · Excel file`);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText(name).getAttribute("title")).toBe(name);
});

it("a sheet: a link and the type", () => {
  render(TrackerName, { props: { snapshot: settingsSnap() } });
  expect(text()).toBe("My tracker · Google Sheets");
  expect(
    screen.getByRole("link", { name: "My tracker" }).getAttribute("href"),
  ).toContain("sheet1");
});
