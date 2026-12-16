import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { must } from "../../test/helpers/must";
import { registerActionClick } from "./action";

const addListener = vi.fn();

const original = (browser as unknown as { action: unknown }).action;

afterEach(() => {
  (browser as unknown as { action: unknown }).action = original;
});

beforeEach(() => {
  addListener.mockReset();
  (browser as unknown as { action: unknown }).action = {
    onClicked: { addListener },
  };
});

describe("registerActionClick", () => {
  it("a toolbar click opens the options page", () => {
    const open = vi.fn(async () => undefined);
    registerActionClick(open);
    expect(addListener).toHaveBeenCalledTimes(1);
    must(addListener.mock.calls[0])[0]();
    expect(open).toHaveBeenCalledTimes(1);
  });
});
