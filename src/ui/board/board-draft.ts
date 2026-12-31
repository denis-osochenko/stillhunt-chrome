/** board HLD §8.5: the add dialog's one draft in storage.local under sh:board-draft; no tab id. */
import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import { isDraft } from "@/service/contract/drafts";
import type { DraftAdapter } from "@/ui/job-form/types";

export const boardDraft: DraftAdapter = {
  read: async () => {
    const v = await readKey<unknown>("local", STORAGE_KEYS.boardDraft);
    return isDraft(v) ? v : null;
  },
  write: (d) => writeKey("local", STORAGE_KEYS.boardDraft, d),
  drop: () => removeKey("local", STORAGE_KEYS.boardDraft),
};
