import { describe, expect, it, vi } from "vitest";
import { clearOnboardingFlag } from "./flag";

const hist = () => ({ state: { k: 1 }, replaceState: vi.fn() });

describe("clearOnboardingFlag", () => {
  it("removes only the onboarding parameter via replaceState", () => {
    const h = hist();
    clearOnboardingFlag(
      { href: "chrome-extension://abc/options.html?onboarding=1&x=2#top" },
      h,
    );
    expect(h.replaceState).toHaveBeenCalledTimes(1);
    const [state, , url] = h.replaceState.mock.calls[0] as [
      unknown,
      string,
      URL,
    ];
    expect(state).toEqual({ k: 1 });
    expect(String(url)).toBe("chrome-extension://abc/options.html?x=2#top");
  });

  it("does nothing without the flag", () => {
    const h = hist();
    clearOnboardingFlag({ href: "chrome-extension://abc/options.html" }, h);
    expect(h.replaceState).not.toHaveBeenCalled();
  });
});
