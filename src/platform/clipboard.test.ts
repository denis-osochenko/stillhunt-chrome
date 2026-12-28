// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "./clipboard";

const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const realExec = (document as { execCommand?: unknown }).execCommand;

function setClipboard(value: unknown): void {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value,
  });
}

function setExec(fn: unknown): void {
  (document as { execCommand?: unknown }).execCommand = fn;
}

afterEach(() => {
  if (realClipboard)
    Object.defineProperty(navigator, "clipboard", realClipboard);
  else delete (navigator as { clipboard?: unknown }).clipboard;
  setExec(realExec);
  document.body.innerHTML = "";
});

describe("copyText", () => {
  it("writes exactly the text and resolves true", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    expect(await copyText("  +44 20 7946 0000 ")).toBe(true);
    expect(writeText).toHaveBeenCalledExactlyOnceWith("  +44 20 7946 0000 ");
  });
  it("looks the method up at each call", async () => {
    const first = vi.fn().mockResolvedValue(undefined);
    const second = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText: first });
    await copyText("a");
    setClipboard({ writeText: second });
    await copyText("b");
    expect(first).toHaveBeenCalledExactlyOnceWith("a");
    expect(second).toHaveBeenCalledExactlyOnceWith("b");
  });
  it("resolves false when the browser refuses, without trying another way", async () => {
    setClipboard({
      writeText: vi.fn().mockRejectedValue(new Error("NotAllowedError")),
    });
    const exec = vi.fn().mockReturnValue(true);
    setExec(exec);
    expect(await copyText("a")).toBe(false);
    expect(exec).not.toHaveBeenCalled();
  });
  it("resolves false when writing throws at once", async () => {
    setClipboard({
      writeText: () => {
        throw new Error("no");
      },
    });
    expect(await copyText("a")).toBe(false);
  });
  it("never reads the clipboard", async () => {
    const readText = vi.fn();
    const read = vi.fn();
    setClipboard({
      writeText: vi.fn().mockResolvedValue(undefined),
      readText,
      read,
    });
    await copyText("a");
    expect(readText).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  describe("without the async clipboard", () => {
    it("copies the selected text of an off-screen field and removes it", async () => {
      setClipboard(undefined);
      let selected = "";
      const exec = vi.fn((command: string) => {
        const field = document.querySelector("textarea");
        selected = field?.value ?? "";
        return command === "copy";
      });
      setExec(exec);
      expect(await copyText("=SUM(1)")).toBe(true);
      expect(exec).toHaveBeenCalledExactlyOnceWith("copy");
      expect(selected).toBe("=SUM(1)");
      expect(document.querySelector("textarea")).toBeNull();
    });
    it("gives focus back to the control that was clicked", async () => {
      setClipboard({});
      setExec(() => true);
      const button = document.createElement("button");
      document.body.append(button);
      button.focus();
      await copyText("a");
      expect(document.activeElement).toBe(button);
    });
    it("resolves false when the document refuses", async () => {
      setClipboard(undefined);
      setExec(() => false);
      expect(await copyText("a")).toBe(false);
    });
    it("resolves false when the document cannot copy at all", async () => {
      setClipboard(undefined);
      setExec(undefined);
      expect(await copyText("a")).toBe(false);
      expect(document.querySelector("textarea")).toBeNull();
    });
  });
});
