import { describe, expect, it, vi } from "vitest";
import type { FailedWrite } from "@/service/contract/snapshot";
import { settingsSnap } from "@@/test/helpers/settings";
import { createFailures } from "./failures";

const f = (id: string, over: Partial<FailedWrite> = {}): FailedWrite => ({
  id,
  type: "detail",
  key: "GitHub",
  company: "GitHub",
  error: { code: "RowNotFound", message: "Gone." },
  at: 1,
  ...over,
});

describe("createFailures", () => {
  it("gives each recorded failure once, oldest first, equal reasons together", () => {
    const ack = vi.fn();
    const failures = createFailures(ack);
    const failed = [
      f("3", { error: { code: "Duplicate", message: "Taken." } }),
      f("2"),
      f("1"),
      f("0", { type: "setStatus" }),
    ];
    expect(failures.unheard(settingsSnap({ failed }))).toBe(
      "Gone. Could not save GitHub: Taken.",
    );
    expect(ack).toHaveBeenCalledExactlyOnceWith(["3", "2", "1"]);
    expect(failures.unheard(settingsSnap({ failed }))).toBeNull();
  });

  it("leaves out a failure that came as an answer", () => {
    const ack = vi.fn();
    const failures = createFailures(ack);
    failures.hear({ status: "done", result: null });
    failures.hear({ status: "failed", error: f("1").error });
    expect(ack).not.toHaveBeenCalled();
    failures.hear({ status: "failed", error: f("1").error, id: "1" });
    expect(ack).toHaveBeenCalledWith(["1"]);
    expect(failures.unheard(settingsSnap({ failed: [f("1")] }))).toBeNull();
  });
});
