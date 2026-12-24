import { PRODUCT_NAME } from "@/config";

/**
 * The three §4.5 notes about the Excel file, verbatim. The Done step (§4.5)
 * and Settings (§6) show the same three.
 */
export const EXCEL_NOTES: readonly string[] = [
  `Chrome may ask for access to this file again. If it offers "Allow on every visit", choose it.`,
  `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
  "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
];
