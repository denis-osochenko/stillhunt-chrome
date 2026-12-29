/** Sends a change to My details and finds out how it went, also when the worker stops before it answers (my-details HLD §5). */
import type { TrackerErrorInfo } from "@/errors";
import { shownDetails } from "@/service/contract/details";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { sameName, type Detail, type DetailChange } from "@/tracker/details";

interface AskDeps {
  change(c: DetailChange): Promise<WriteOutcome>;
  undoRemove(token: string): Promise<WriteOutcome>;
  load(): Promise<unknown>;
  read(): Promise<TrackerSnapshot | null>;
}

/** The worker answered, with an error. Without an answer there is no code, or `Unknown`. */
function answered(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && code !== "Unknown";
}

/** Whether the list holds what the change asked for. */
export function holds(list: readonly Detail[], c: DetailChange): boolean {
  const name = c.type === "editDetail" && c.field === "name" ? c.text : c.name;
  const d = list.find((x) => sameName(x.name, name));
  if (c.type === "removeDetail") return d === undefined;
  if (d === undefined) return false;
  if (c.type === "addDetail") return d.value === c.value;
  return d[c.field] === c.text;
}

export function createAsk(deps: AskDeps) {
  /**
   * `c` is what `send` asks for. With `again` the worker knows the change by its
   * token: sent once more, it is made if it was not, and answered as made if it was.
   */
  async function outcome(
    send: () => Promise<WriteOutcome>,
    c: DetailChange,
    again: boolean,
  ): Promise<WriteOutcome> {
    try {
      return await send();
    } catch (e) {
      const failed: WriteOutcome = {
        status: "failed",
        error: e as TrackerErrorInfo,
      };
      if (answered(e)) return failed;
      // The worker keeps a change before it tries it. Woken up, it goes on with it: ask what the list holds then.
      await deps.load().catch(() => {});
      const s = await deps.read().catch(() => null);
      const waits = s?.pendingDetails?.findLast(
        (p) => !p.written && p.change.name === c.name,
      );
      const list = shownDetails(s);
      if (waits && list && holds(list, c)) {
        const error = s?.error ?? { code: "Offline", message: "" };
        return { status: "queued", id: waits.id, error };
      }
      if (again) return send().catch(() => failed);
      return list && holds(list, c) ? { status: "done", result: null } : failed;
    }
  }

  return {
    change: (c: DetailChange) =>
      outcome(() => deps.change(c), c, c.type === "removeDetail"),
    /** `back` is the detail that Undo puts back. */
    undoRemove: (token: string, back: Detail) =>
      outcome(
        () => deps.undoRemove(token),
        { type: "addDetail", ...back },
        true,
      ),
  };
}
