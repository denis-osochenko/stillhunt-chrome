import type { Onboarding } from "@/ui/onboarding/controller.svelte";
import type { ExcelFlow } from "@/ui/storage/excel/flow.svelte";
import type { GoogleFlow } from "@/ui/storage/google-sheets/flow.svelte";

/**
 * Set-up with what both storages' cards and steps call on one object, so a controller test drives a whole path through it.
 * Where the names meet, set-up's own member wins; the Excel flow is at `excel`.
 */
export function withFlows(ctl: Onboarding) {
  const google = ctl.flowOf("google-sheets") as GoogleFlow;
  const excel = ctl.flowOf("excel") as ExcelFlow;
  const one = Object.defineProperties(
    {},
    {
      ...Object.getOwnPropertyDescriptors(google),
      ...Object.getOwnPropertyDescriptors(ctl),
      excel: { value: excel },
      refused: { get: () => excel.refused },
      chooseGoogle: { value: () => ctl.choose("google-sheets") },
      chooseExcel: { value: () => ctl.choose("excel") },
    },
  );
  return one as Omit<GoogleFlow, keyof Onboarding> &
    Onboarding & {
      excel: ExcelFlow;
      readonly refused: string;
      chooseGoogle(): Promise<void>;
      chooseExcel(): Promise<void>;
    };
}
