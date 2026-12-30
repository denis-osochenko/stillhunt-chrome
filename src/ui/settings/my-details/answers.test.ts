import { describe, expect, it } from "vitest";
import type { DetailChange } from "@/tracker/details";
import {
  DETAILS,
  fakeWorker,
  offline,
  refusal as refused,
  removedRow,
} from "@@/test/helpers/my-details";
import { accepted, ask, refusal } from "./answers";

const change: DetailChange = { kind: "remove", name: "Email" };

describe("ask", () => {
  it("answers what the worker says, and a call that broke as lost", async () => {
    const worker = fakeWorker();
    worker.answers.push(offline(), new Error("port closed"));
    const rpc = worker.rpc as never;
    expect(await ask(rpc, change)).toEqual(offline());
    expect(await ask(rpc, change)).toEqual({
      status: "lost",
      message: "Something went wrong. Try again.",
    });
  });
});

describe("accepted", () => {
  it("done: the list of the sheet and the removed row", () => {
    const removed = removedRow("Email", "x");
    const result = { details: DETAILS.slice(0, 1), removed };
    expect(accepted({ status: "done", result }, change, DETAILS)).toEqual({
      next: DETAILS.slice(0, 1),
      note: null,
      removed,
    });
  });

  it("queued: the list with the change, that it waits, and its queue entry", () => {
    const answer = accepted(offline("q1"), change, DETAILS);
    expect(answer?.next.map((d) => d.name)).toEqual(["Full name", "GitHub"]);
    expect(answer?.note).toMatch(/^Not saved yet/);
    expect(answer?.entry).toBe("q1");
  });

  it("anything else: null", () => {
    expect(accepted(refused("ReadOnly", "x"), change, DETAILS)).toBeNull();
    expect(
      accepted({ status: "lost", message: "x" }, change, DETAILS),
    ).toBeNull();
  });
});

describe("refusal", () => {
  it.each([
    [refused("RowNotFound", "Gone."), "Gone."],
    [refused("ReadOnly", "View only."), "Could not save: View only."],
    [{ status: "lost", message: "Lost." } as const, "Lost."],
  ])("%j", (answer, text) => {
    expect(refusal(answer)).toBe(text);
  });
});
