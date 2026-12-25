import { runBackendContract } from "@@/test/contracts/backend/suite";
import { excelHarness } from "@@/test/helpers/excel-backend";

runBackendContract("excel-file", async (seed) => {
  const h = await excelHarness(seed, { formatOnLoad: false });
  return { backend: h.backend, read: h.read, readRules: h.readRules };
});
