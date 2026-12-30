import type { TrackerBackend } from "@/backends/types";
import type {
  DetailChange,
  DetailResult,
  RemovedDetail,
} from "@/tracker/details";
import { must } from "./must";

/** Removes a detail as the worker does: with the row that the backend hands over before it writes. */
export async function removeDetail(
  backend: Pick<TrackerBackend, "changeDetail">,
  name: string,
): Promise<DetailResult & { removed: RemovedDetail }> {
  let removed: RemovedDetail | undefined;
  const { details } = await backend.changeDetail(
    { kind: "remove", name },
    {
      sending: async (attempt) => {
        // As the worker stores it.
        removed = structuredClone(attempt.removed);
      },
    },
  );
  return { details, removed: must(removed) };
}

export const undoOf = ({
  removed,
}: {
  removed: RemovedDetail;
}): DetailChange => ({ kind: "restore", ...removed });
