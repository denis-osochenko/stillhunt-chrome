/** An Excel tracker for a test: set-up with a file that is already there, and what the file says. */
import type { ExcelFiles } from "./pages/excel-file";
import type { OnboardingPage } from "./pages/onboarding.page";

export const NAME = "Jobs.xlsx";

/** Set-up with a file that is already there. */
export async function openTracker(
  files: ExcelFiles,
  onboarding: OnboardingPage,
  bytes: Uint8Array,
  name = NAME,
): Promise<void> {
  await files.write(name, bytes);
  await onboarding.tab.bringToFront(); // a page behind another draws once a second
  await onboarding.open();
  await onboarding.storage("Excel file").click();
  await files.answer(onboarding.tab, { file: name });
  await onboarding.button("Open an existing tracker").click();
  await onboarding.finish();
}

/** The job of one company in the file; empty while it has none. */
export async function job(
  files: ExcelFiles,
  company: string,
): Promise<Record<string, string>> {
  const jobs = await files.jobs(NAME);
  return jobs.find((j) => j["Company"] === company) ?? {};
}
