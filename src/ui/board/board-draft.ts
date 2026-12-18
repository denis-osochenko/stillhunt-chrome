/** board HLD §8.5: the add dialog's one draft in storage.local under sh:board-draft; no tab id. */
import {
  STORAGE_KEYS,
  readKey,
  removeKey,
  writeKey,
} from "../../platform/storage";
import type { DraftAdapter, Draft } from "../job-form/types";

const STRINGS = ["company", "title", "link", "status", "salary", "notes"];

function valid(v: unknown): v is Draft {
  if (typeof v !== "object" || v === null) return false;
  const d = v as Record<string, unknown>;
  return (
    STRINGS.every((k) => typeof d[k] === "string") &&
    typeof d.linkEdited === "boolean" &&
    typeof d.updatedAt === "number"
  );
}

export const boardDraft: DraftAdapter = {
  read: async () => {
    const v = await readKey<unknown>("local", STORAGE_KEYS.boardDraft);
    return valid(v) ? v : null;
  },
  write: (d) => writeKey("local", STORAGE_KEYS.boardDraft, d),
  drop: () => removeKey("local", STORAGE_KEYS.boardDraft),
};
