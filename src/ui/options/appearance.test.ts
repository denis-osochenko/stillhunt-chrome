// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setScheme, storedScheme } from "../color-scheme";
import AppearanceSection from "./AppearanceSection.svelte";

vi.mock("../color-scheme", () => ({
  storedScheme: vi.fn(),
  setScheme: vi.fn(async () => {}),
}));

const radio = (name: string) => screen.getByRole("radio", { name });
const checked = (name: string) => radio(name).getAttribute("aria-checked");

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(storedScheme).mockResolvedValue(null);
});

describe("AppearanceSection", () => {
  it("shows the section, its lead and the Theme control", () => {
    render(AppearanceSection);
    expect(screen.getByRole("heading", { name: "Appearance" })).not.toBeNull();
    expect(screen.getByText("For this browser.")).not.toBeNull();
    expect(screen.getByRole("radiogroup", { name: "Theme" })).not.toBeNull();
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual([
      "System",
      "Light",
      "Dark",
    ]);
  });

  it("no stored choice shows System checked", () => {
    render(AppearanceSection);
    expect(checked("System")).toBe("true");
    expect(checked("Light")).toBe("false");
    expect(checked("Dark")).toBe("false");
  });

  it("shows the stored choice", async () => {
    vi.mocked(storedScheme).mockResolvedValue("dark");
    render(AppearanceSection);
    await waitFor(() => expect(checked("Dark")).toBe("true"));
    expect(checked("System")).toBe("false");
    expect(checked("Light")).toBe("false");
  });

  it("a pick writes the theme; System writes null", async () => {
    vi.mocked(storedScheme).mockResolvedValue("light");
    render(AppearanceSection);
    await waitFor(() => expect(checked("Light")).toBe("true"));
    fireEvent.click(radio("Dark"));
    expect(setScheme).toHaveBeenLastCalledWith("dark");
    await waitFor(() => expect(checked("Dark")).toBe("true"));
    fireEvent.click(radio("System"));
    expect(setScheme).toHaveBeenLastCalledWith(null);
    await waitFor(() => expect(checked("System")).toBe("true"));
  });
});
