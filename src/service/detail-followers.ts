/** Which waiting changes to My details depend on one that was refused (my-details HLD §5). Pure. */
import type { DetailOp } from "@/backends/ops/detail-ops";
import { sameName } from "@/tracker/details";

/** What becomes of a waiting change: it runs as it is, is dropped, or runs under another name. */
export type Fate = "keep" | "drop" | DetailOp;

/** The name a change gives to a detail; null when it leaves the names alone. */
function givenName(op: DetailOp): string | null {
  if (op.type === "addDetail" || op.type === "restoreDetail") return op.name;
  return op.type === "editDetail" && op.field === "name" ? op.text : null;
}

/** Whether the change leaves no detail under the name it was made for. */
const leavesName = (op: DetailOp): boolean =>
  op.type === "removeDetail" ||
  (op.type === "editDetail" && op.field === "name");

/**
 * The fate of each change in `later`, which wait behind the refused one, in order.
 * They name the detail as `refused` would have named it. A row of that name in the
 * sheet is another detail, so none of them may reach it: behind a refused rename
 * they go to the detail under its old name, behind a refused add they are dropped.
 */
export function afterRefusal(
  refused: DetailOp,
  later: readonly DetailOp[],
): Fate[] {
  let name = givenName(refused);
  let real = refused.type === "editDetail" ? refused.name : null;
  return later.map((op): Fate => {
    if (name === null) return "keep";
    const given = givenName(op);
    if (
      (op.type === "editDetail" || op.type === "removeDetail") &&
      sameName(op.name, name)
    ) {
      // From here on the detail has the name this change gives it, if it runs.
      if (leavesName(op)) name = real === null ? given : null;
      return real === null ? "drop" : { ...op, name: real };
    }
    if (given !== null && sameName(given, name)) name = null;
    else if (given !== null && real !== null && sameName(given, real))
      real = null;
    return "keep";
  });
}
