import type { TrackerBackend } from "@/backends/types";
import type { DetailChange, RemovedDetail } from "@/tracker/details";

/** The Undo of a removal, as the page asks for it. */
export const restoreOf = ({
  name,
  value,
  after,
}: Pick<RemovedDetail, "name" | "value" | "after">): Extract<
  DetailChange,
  { kind: "restore" }
> => ({
  kind: "restore",
  name,
  value,
  after,
});

/** Removes the detail the way the service does; answers the kept copy, which has gone through storage. */
export async function removeDetail(
  backend: TrackerBackend,
  name: string,
  kept?: RemovedDetail,
): Promise<RemovedDetail> {
  let copy = kept;
  await backend.changeDetails(
    { kind: "remove", name },
    {
      ...(kept ? { kept: { removed: kept } } : {}),
      keep: async ({ removed }) => {
        copy = JSON.parse(JSON.stringify(removed)) as RemovedDetail;
      },
    },
  );
  if (!copy) throw new Error(`Nothing was kept of ${name}`);
  return copy;
}

export const undoRemoval = (
  backend: TrackerBackend,
  kept: RemovedDetail,
): Promise<void> =>
  backend.changeDetails(restoreOf(kept), {
    kept: { removed: kept },
    keep: async () => {},
  });
