import { runBackendContract } from "@@/test/contracts/backend/suite";
import {
  backendFor,
  readTables,
  ruleXml,
  trackerBytes,
} from "@@/test/helpers/excel-tracker";
import { isOurFormula } from "@/tracker/formulas";
import { Workbook } from "../xlsx/workbook";
import { descendants, textOf } from "../xlsx/xml";

runBackendContract("excel", async (seed) => {
  const { backend, handle } = backendFor(
    trackerBytes({
      tables: seed.tables,
      ...(seed.formulas ? { formulas: seed.formulas } : {}),
      main: {
        after: ruleXml([...(seed.ourRules ?? []), ...(seed.userRules ?? [])]),
      },
    }),
    // Formatting on load is tested in backend.test.ts; sorting on load is part of the contract.
    { today: () => seed.today, formatOnLoad: false, sortOnLoad: true },
  );
  return {
    backend,
    read: () => readTables(handle.bytes),
    readRules: async () => {
      const book = await Workbook.open(handle.bytes);
      const xml = book.pkg.xml("/xl/worksheets/sheet1.xml");
      const formulas = xml
        ? descendants(xml.root, "formula").map((f) => textOf(f))
        : [];
      return {
        ours: formulas.filter(isOurFormula).length,
        user: formulas.filter((f) => !isOurFormula(f)),
      };
    },
  };
});
