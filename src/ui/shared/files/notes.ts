/** What a user of an Excel tracker must know; the same words in set-up, Settings and notices. */
import { PRODUCT_NAME } from "@/config";

export const NO_SIDE_EDITS = `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`;

export const FILE_NOTES: readonly string[] = [
  'Chrome may ask for access to this file again. If it offers "Allow on every visit", choose it.',
  NO_SIDE_EDITS,
  "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
];

export const BACKUP_NOTE =
  "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs.";
