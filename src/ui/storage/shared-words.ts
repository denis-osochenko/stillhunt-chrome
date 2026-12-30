/** Pieces of the texts that read alike for every storage. */
import { PRODUCT_NAME } from "@/config";

export const statuses = (place: string): string =>
  `Labels you give each job, grouped by category. A category's colour comes from the Categories tab in your ${place} and tints its rows and status pills.`;
export const OTHER_ROLE =
  "Change the company or title to add a different role.";
export const accessNeeded = (name: string): string =>
  `${PRODUCT_NAME} needs access to “${name}” to add this job. Click Add to tracker again and allow it.`;
