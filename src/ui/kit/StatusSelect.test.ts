// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import { toneFromColour } from "@/tracker/tone";
import StatusSelect from "./StatusSelect.svelte";

afterEach(() => {
  cleanup();
});

describe("StatusSelect", () => {
  const options = [
    { value: "", label: "None", tone: null },
    { value: "Applied", label: "Applied", tone: null },
    { value: "Offer", label: "Offer", tone: toneFromColour("#2f855a") },
  ];

  it("marks the field tinted only when asked", () => {
    const props = { id: "s", value: "Offer", options, onchange: () => {} };
    render(StatusSelect, { props: { ...props, tinted: true } });
    expect(document.querySelector(".sel")?.classList.contains("tinted")).toBe(
      true,
    );
    cleanup();
    render(StatusSelect, { props });
    expect(document.querySelector(".sel")?.classList.contains("tinted")).toBe(
      false,
    );
  });

  it("labels the select, shows the tone dot of the value, a neutral dot for a value without a tone and none for the empty choice", () => {
    render(StatusSelect, {
      props: {
        id: "s",
        label: "Status",
        value: "Offer",
        options,
        onchange: () => {},
      },
    });
    const select = screen.getByLabelText("Status") as HTMLSelectElement;
    expect(select.value).toBe("Offer");
    const dotOf = (v: string) =>
      document.querySelector(`option[value="${v}"] [data-testid="status-dot"]`);
    const dot = dotOf("Offer");
    expect(dot?.classList.contains("sh-dot")).toBe(true);
    expect(dot?.getAttribute("style")).toContain(
      `--tone-dot-light: ${must(toneFromColour("#2f855a")).light.dot}`,
    );
    cleanup();
    render(StatusSelect, {
      props: { id: "s", value: "Applied", options, onchange: () => {} },
    });
    const neutral = dotOf("Applied");
    expect(neutral?.classList.contains("sh-dot")).toBe(true);
    expect(neutral?.getAttribute("style")).toBeNull();
    cleanup();
    render(StatusSelect, {
      props: { id: "s", value: "", options, onchange: () => {} },
    });
    expect(dotOf("")).toBeNull();
    expect(document.querySelector("label")).toBeNull();
  });

  it("lists ungrouped options first, then one optgroup per group in first-appearance order", () => {
    render(StatusSelect, {
      props: {
        id: "s",
        value: "",
        options: [
          { value: "a", label: "A", tone: null, group: "Zeta" },
          { value: "", label: "None", tone: null },
          { value: "b", label: "B", tone: null, group: "Alpha" },
          { value: "c", label: "C", tone: null, group: "Zeta" },
          { value: "d", label: "D", tone: null },
        ],
        onchange: () => {},
      },
    });
    const select = document.querySelector("select") as HTMLSelectElement;
    const kids = Array.from(select.children).filter(
      (el) => el.tagName !== "BUTTON",
    );
    expect(
      kids.map((el) =>
        el.tagName === "OPTGROUP"
          ? [
              el.getAttribute("label"),
              Array.from(el.querySelectorAll("option")).map((o) => o.value),
            ]
          : (el as HTMLOptionElement).value,
      ),
    ).toEqual(["", "d", ["Zeta", ["a", "c"]], ["Alpha", ["b"]]]);
  });

  it("paints the tone on the field only when tinted and the value is not empty", () => {
    const props = { id: "s", value: "Offer", options, onchange: () => {} };
    render(StatusSelect, { props: { ...props, tinted: true } });
    expect(document.querySelector(".sel")?.getAttribute("style")).toContain(
      `--tone-bg-light: ${must(toneFromColour("#2f855a")).light.bg}`,
    );
    cleanup();
    render(StatusSelect, { props });
    expect(document.querySelector(".sel")?.getAttribute("style")).toBeNull();
    cleanup();
    render(StatusSelect, { props: { ...props, value: "", tinted: true } });
    expect(document.querySelector(".sel")?.getAttribute("style")).toBeNull();
  });

  it("draws the closed field and the open list with the customizable select", () => {
    const css = readFileSync("src/ui/kit/StatusSelect.svelte", "utf8");
    expect(css).toMatch(
      /select,\s*select::picker\(select\)\s*{\s*appearance: base-select;/,
    );
    expect(css).toContain("<selectedcontent>");
  });

  it("reports the chosen value, passes disabled and describedby through", async () => {
    const onchange = vi.fn();
    render(StatusSelect, {
      props: {
        id: "s",
        label: "Status",
        value: "",
        options,
        describedby: "hint",
        onchange,
      },
    });
    const select = screen.getByLabelText("Status") as HTMLSelectElement;
    expect(select.getAttribute("aria-describedby")).toBe("hint");
    expect(select.disabled).toBe(false);
    await fireEvent.change(select, { target: { value: "Applied" } });
    expect(onchange).toHaveBeenCalledWith("Applied");
    cleanup();
    render(StatusSelect, {
      props: {
        id: "s",
        label: "Status",
        value: "",
        options,
        disabled: true,
        onchange,
      },
    });
    expect(
      (screen.getByLabelText("Status") as HTMLSelectElement).disabled,
    ).toBe(true);
  });

  describe("Esc", () => {
    const outer = vi.fn();
    function setup() {
      outer.mockClear();
      document.body.addEventListener("keydown", outer);
      render(StatusSelect, {
        props: { id: "s", value: "", options, onchange: () => {} },
      });
      const select = must(document.querySelector("select"));
      return { select, outer };
    }
    afterEach(() => {
      document.body.removeEventListener("keydown", outer);
      vi.restoreAllMocks();
    });

    it("stays inside the select while its picker is open", async () => {
      const { select, outer } = setup();
      vi.spyOn(select, "matches").mockImplementation((q) => q === ":open");
      await fireEvent.keyDown(select, { key: "Escape" });
      expect(outer).not.toHaveBeenCalled();
    });

    it("bubbles when the picker is closed, or when the DOM cannot tell (the selector throws)", async () => {
      const { select, outer } = setup();
      await fireEvent.keyDown(select, { key: "Escape" });
      expect(outer).toHaveBeenCalledTimes(1);
      vi.spyOn(select, "matches").mockImplementation(() => {
        throw new SyntaxError(":open");
      });
      await fireEvent.keyDown(select, { key: "Escape" });
      expect(outer).toHaveBeenCalledTimes(2);
    });

    it("lets other keys through while the picker is open", async () => {
      const { select, outer } = setup();
      vi.spyOn(select, "matches").mockImplementation((q) => q === ":open");
      await fireEvent.keyDown(select, { key: "ArrowDown" });
      expect(outer).toHaveBeenCalledTimes(1);
    });
  });
});
