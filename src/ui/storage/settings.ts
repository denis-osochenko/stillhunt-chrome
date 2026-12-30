/** The parts of each storage that only Settings shows; the popup and the board may not import this. */
import type { BackendType } from "@/backends/types";
import DisconnectSection from "./excel/DisconnectSection.svelte";
import ExcelTracker from "./excel/ExcelTracker.svelte";
import AccountSection from "./google-sheets/AccountSection.svelte";
import type { StorageSettingsUi } from "./types";

export const SETTINGS_PARTS: Record<BackendType, StorageSettingsUi> = {
  "google-sheets": { trackerBlock: null, accountSection: AccountSection },
  excel: { trackerBlock: ExcelTracker, accountSection: DisconnectSection },
};

export const settingsPartsOf = (
  type: BackendType | null | undefined,
): StorageSettingsUi => SETTINGS_PARTS[type ?? "google-sheets"];
