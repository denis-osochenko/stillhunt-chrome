import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { noticeOf } from "./notice";

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "Jobs", id: "s1" },
    schema: null,
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: Date.UTC(2026, 11, 18, 14, 2),
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

describe("noticeOf (PRD §5.2, first that applies)", () => {
  it("is null when nothing needs attention or there is no snapshot", () => {
    expect(noticeOf(snap())).toBeNull();
    expect(noticeOf(null)).toBeNull();
  });

  it("view-only wins over everything", () => {
    const n = noticeOf(
      snap({
        readOnly: true,
        error: { code: "AuthExpired", message: "x" },
        pendingWrites: 2,
      }),
    );
    expect(n).toEqual({
      kind: "readOnly",
      text: `“Jobs” is view-only. ${PRODUCT_NAME} can show it but can't move or edit jobs. Ask the owner for edit access, then Reconnect in Settings.`,
      action: "Settings",
    });
  });

  it("signed out beats a failed read", () => {
    expect(
      noticeOf(snap({ error: { code: "AuthExpired", message: "x" } })),
    ).toEqual({
      kind: "signIn",
      text: "Signed out of Google. Sign in to save changes and see the latest copy.",
      action: "Sign in",
    });
  });

  it("a failed read names the time of the copy shown", () => {
    expect(
      noticeOf(snap({ error: { code: "Offline", message: "x" }, stale: true })),
    ).toEqual({
      kind: "readFailed",
      text: "Couldn't reach your sheet. Showing the copy from 14:02.",
      action: "Try again",
    });
  });

  it("counts waiting changes, without an action", () => {
    expect(noticeOf(snap({ pendingWrites: 2, waitingWrites: 2 }))).toEqual({
      kind: "pending",
      text: "2 changes waiting to be saved. They will be saved when the tracker is reachable.",
      action: null,
    });
    expect(noticeOf(snap({ pendingWrites: 1, waitingWrites: 1 }))?.text).toBe(
      "1 change waiting to be saved. It will be saved when the tracker is reachable.",
    );
  });

  it("a write in its first try is not a waiting change", () => {
    expect(noticeOf(snap({ pendingWrites: 1, waitingWrites: 0 }))).toBeNull();
  });

  it("a snapshot without waitingWrites shows no pending notice", () => {
    expect(noticeOf(snap({ pendingWrites: 3 }))).toBeNull();
  });

  describe("siteNudge", () => {
    const nudge = { siteId: "linkedin", name: "LinkedIn" };

    it("is the lowest priority line, with Allow and Not here", () => {
      expect(noticeOf(snap(), nudge)).toEqual({
        kind: "siteNudge",
        text: "LinkedIn is on in your tracker. Allow it in this browser?",
        action: "Allow",
        secondary: "Not here",
        siteId: "linkedin",
      });
      expect(noticeOf(snap(), null)).toBeNull();
      expect(noticeOf(null, nudge)).toBeNull();
    });

    it("loses to readOnly, signIn, readFailed and pending", () => {
      const kind = (o: Partial<TrackerSnapshot>) =>
        noticeOf(snap(o), nudge)?.kind;
      expect(kind({ readOnly: true })).toBe("readOnly");
      expect(
        kind({ error: { code: "AuthExpired", message: "x" } as never }),
      ).toBe("signIn");
      expect(kind({ error: { code: "Network", message: "x" } as never })).toBe(
        "readFailed",
      );
      expect(kind({ waitingWrites: 2 })).toBe("pending");
    });
  });
});

describe("noticeOf with an Excel tracker", () => {
  const file = { backend: "excel" } as const;

  it.each(["FileAccess", "FileBusy", "Unknown"] as const)(
    "leaves %s to the file notice",
    (code) => {
      const s = snap({
        ...file,
        readOnly: true,
        error: { code, message: "x" },
      });
      expect(noticeOf(s)).toBeNull();
    },
  );

  it("never calls it view-only", () => {
    expect(noticeOf(snap({ ...file, readOnly: true }))).toBeNull();
  });
});
