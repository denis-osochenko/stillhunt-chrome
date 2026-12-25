// The test with a tracker-file helper; every one of them ends with the check
// that nothing asked Google (M14).
import { test as base } from "../fixtures";
import { ExcelFile } from "./excel-file";

export const test = base.extend<{ excel: ExcelFile }>({
  excel: async ({ context, serviceWorker, extensionId }, use) => {
    const excel = new ExcelFile(context, serviceWorker, extensionId);
    await excel.install();
    await use(excel);
    await excel.expectNoGoogle();
  },
});

export { expect } from "../fixtures";
