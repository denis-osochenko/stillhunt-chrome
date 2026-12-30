import { describe, expect, it } from "vitest";
import type { DetailEdit } from "@/tracker/details";
import {
  DETAILS,
  fakeWorker,
  offline,
  refusal as refused,
} from "@@/test/helpers/my-details";
import { accepted, ask, refusal } from "./answers";

const change: DetailEdit = { kind: "remove", name: "Email" };

const request = { id: "r1", tracker: "sheet1", change };

describe("ask", () => {
  it("answers what the worker says, and a call that broke as lost", async () => {
    const worker = fakeWorker();
    worker.answers.push(offline(), new Error("port closed"));
    const rpc = worker.rpc as never;
    expect(await ask(rpc, request)).toEqual(offline());
    expect(await ask(rpc, request)).toEqual({
      status: "lost",
      message: "Something went wrong. Try again.",
    });
  });
});

describe("accepted", () => {
  it("done: the list of the sheet", () => {
    const result = { details: DETAILS.slice(0, 1) };
    expect(accepted({ status: "done", result }, change, DETAILS)).toEqual({
      next: DETAILS.slice(0, 1),
      note: null,
    });
  });

  it("queued: the list with the change, and that it waits", () => {
    const answer = accepted(offline("q1"), change, DETAILS);
    expect(answer?.next.map((d) => d.name)).toEqual(["Full name", "GitHub"]);
    expect(answer?.note).toMatch(/^Not saved yet/);
  });

  it("anything else: null", () => {
    expect(accepted(refused("ReadOnly", "x"), change, DETAILS)).toBeNull();
  });

  it("lost: most likely stored, so the list with the change, and what went wrong", () => {
    const answer = accepted({ status: "lost", message: "x" }, change, DETAILS);
    expect(answer?.next.map((d) => d.name)).toEqual(["Full name", "GitHub"]);
    expect(answer?.note).toBe("x");
    expect(answer).not.toHaveProperty("waits");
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
