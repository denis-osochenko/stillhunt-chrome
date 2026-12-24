import { describe, expect, it } from "vitest";
import { richXlsx } from "@@/test/helpers/rich-workbook";
import { packageProblems, readParts } from "@@/test/helpers/workbook";
import { moveReferences } from "./references";
import { openWorkbook } from "./workbook";

describe("comments", () => {
  it("stay with their jobs: text, author, shape and thread", async () => {
    const wb = await openWorkbook(
      richXlsx({
        rows: [["Company"], ["a"], ["b"], ["c"]],
        comments: ["A1", "A2", "A4"],
        threaded: ["A4"],
      }),
    );
    const next = wb.copy();
    const map = { last: 4, order: [4, null, 2, 3] };
    moveReferences(next, "Tracker", map);
    next.sheet("Tracker").applyRowMap(map);
    const bytes = await next.toBytes();
    expect(packageProblems(bytes)).toEqual([]);
    const parts = readParts(bytes);
    const classic = parts["xl/comments1.xml"] as string;
    expect(
      [...classic.matchAll(/ref="(\w+)" authorId="0"><text><t>on (\w+)/g)].map(
        (m) => `${m[2]}>${m[1]}`,
      ),
    ).toEqual(["A1>A1", "A4>A2", "A2>A4"]);
    const shapes = parts["xl/drawings/vmlDrawing1.vml"] as string;
    expect(shapes).toContain(
      "<x:Anchor>1, 15, 3, 2, 3, 15, 6, 16</x:Anchor><x:Row>3</x:Row>",
    );
    expect(shapes).toContain("<x:Row>1</x:Row>");
    expect(parts["xl/threadedComments/threadedComment1.xml"]).toContain(
      'ref="A2"',
    );
  });
});
