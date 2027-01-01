// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { keepFocus } from "./card-el";

const ctl = { board: { columns: [] }, view: {} } as unknown as Parameters<
  typeof keepFocus
>[0];
const button = (part: string) =>
  must(document.querySelector<HTMLElement>(`[data-key="k"] .${part}`));

beforeEach(() => {
  document.body.innerHTML = `<div data-key="k"><button class="body"></button><button class="more"></button></div><input>`;
});
afterEach(() => {
  document.body.innerHTML = "";
});

describe("keepFocus", () => {
  it("gives the focus back to the same button of the card when the redraw dropped it", async () => {
    button("more").focus();
    const kept = keepFocus(ctl);
    button("more").blur(); // what moving the element does
    await kept;
    expect(document.activeElement).toBe(button("more"));
  });

  it("leaves the focus where the user went meanwhile", async () => {
    button("body").focus();
    const kept = keepFocus(ctl);
    const input = must(document.querySelector("input"));
    input.focus();
    await kept;
    expect(document.activeElement).toBe(input);
  });
});
