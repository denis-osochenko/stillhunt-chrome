import { DRIVE_FILES } from "./provision";
import type { SheetsClient } from "./client";

/** add-page HLD §4.2: whether the signed-in user may edit the file (Drive capabilities). Fails with NotFound for a missing file. */
export async function canEdit(
  client: SheetsClient,
  fileId: string,
): Promise<boolean> {
  const res = await client.get<{ capabilities?: { canEdit?: unknown } }>(
    DRIVE_FILES + encodeURIComponent(fileId),
    { fields: "capabilities/canEdit" },
  );
  return res.capabilities?.canEdit === true;
}
