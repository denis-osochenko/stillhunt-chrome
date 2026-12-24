import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { SchemaError } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import {
  REASON_LOCKED,
  REASON_MOVED,
  REASON_NOWRITABLE,
  REASON_UNREADABLE,
  fileProblemMessage,
  readError,
  unkeepableError,
  unkeepableReason,
  writeError,
} from "./errors";
import { XmlError } from "./xml";
import { XlsxError } from "./xlsx";
import { readZip, ZipError } from "./zip";

const NAME = "Job tracker 2026-12.xlsx";

const domError = (name: string): Error => {
  const e = new Error("boom");
  e.name = name;
  return e;
};

describe("reasons and messages", () => {
  it("the §7.2 reasons are verbatim", () => {
    expect(REASON_MOVED).toBe("it was moved, renamed or deleted");
    expect(REASON_LOCKED).toBe("another program is using it");
    expect(REASON_NOWRITABLE).toBe("it can't be changed");
    expect(REASON_UNREADABLE).toBe("it isn't a readable Excel file");
  });
  it("unkeepableReason is verbatim", () => {
    expect(unkeepableReason("a chart")).toBe(
      `it contains a chart, which ${PRODUCT_NAME} can't keep safely`,
    );
  });
  it("fileProblemMessage prefixes the notice", () => {
    expect(fileProblemMessage(NAME, REASON_MOVED)).toBe(
      `Can't use "${NAME}": it was moved, renamed or deleted.`,
    );
  });
});

describe("readError", () => {
  it("passes a TrackerError through", () => {
    const e = new TrackerError("Duplicate", "dup");
    expect(readError(NAME, e)).toBe(e);
  });
  it("maps an encrypted zip to the password refusal", () => {
    const e = readError(
      NAME,
      new ZipError("encrypted", `ZIP entry "xl/workbook.xml" is encrypted`),
    );
    expect(e.code).toBe("SchemaInvalid");
    expect(e.message).toBe(
      `"${NAME}" has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    );
    expect(e.reason).toBe(REASON_UNREADABLE);
  });
  it("maps a password-protected container to the password refusal", async () => {
    // A legacy Office container whose UTF-16LE stream names include
    // "EncryptedPackage" — readZip refuses it as encrypted (PRD §4.4).
    const head = Uint8Array.from([
      0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
    ]);
    const names = Uint8Array.from(
      [..."EncryptedPackage"].flatMap((ch) => [ch.charCodeAt(0), 0]),
    );
    const bytes = new Uint8Array(head.length + names.length);
    bytes.set(head, 0);
    bytes.set(names, head.length);
    const error = await readZip(bytes).catch((e: unknown) => e);
    const e = readError(NAME, error);
    expect(e.code).toBe("SchemaInvalid");
    expect(e.message).toBe(
      `"${NAME}" has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    );
    expect(e.reason).toBe(REASON_UNREADABLE);
  });
  it("maps corrupt, unsupported and unreadable packages to the same refusal", () => {
    const cases: unknown[] = [
      new ZipError("corrupt", "CRC"),
      new ZipError("unsupported", "ZIP64"),
      new XlsxError("The workbook has no sheets"),
      new XmlError("Unclosed comment"),
    ];
    for (const e of cases) {
      const mapped = readError(NAME, e);
      expect(mapped.code).toBe("SchemaInvalid");
      expect(mapped.message).toBe(
        `"${NAME}" isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
      );
      expect(mapped.reason).toBe(REASON_UNREADABLE);
    }
  });
  it("keeps the message of a SchemaError", () => {
    const e = readError(
      NAME,
      new SchemaError('The sheet "Tracker" is missing.'),
    );
    expect(e.code).toBe("SchemaInvalid");
    expect(e.message).toBe('The sheet "Tracker" is missing.');
    expect(e.reason).toBeUndefined();
  });
  it("maps a withdrawn access to NoFileAccess", () => {
    for (const name of ["NotAllowedError", "SecurityError"]) {
      const e = readError(NAME, domError(name));
      expect(e.code).toBe("NoFileAccess");
    }
  });
  it("maps a missing file to NotFound with the moved reason", () => {
    const e = readError(NAME, domError("NotFoundError"));
    expect(e.code).toBe("NotFound");
    expect(e.message).toBe(
      `Can't use "${NAME}": it was moved, renamed or deleted.`,
    );
    expect(e.reason).toBe(REASON_MOVED);
  });
  it("maps anything else to Unknown", () => {
    const e = readError(NAME, new Error("weird"));
    expect(e.code).toBe("Unknown");
    expect(e.message).toBe("weird");
  });
});

describe("writeError", () => {
  it("passes a TrackerError through", () => {
    const e = new TrackerError("Conflict", "changed", { Status: "Saved" });
    expect(writeError(NAME, e)).toBe(e);
  });
  it("maps a withdrawn access to NoFileAccess", () => {
    for (const name of ["NotAllowedError", "SecurityError"]) {
      expect(writeError(NAME, domError(name)).code).toBe("NoFileAccess");
    }
  });
  it("maps a locked file to ReadOnly with the locked reason", () => {
    const e = writeError(NAME, domError("NoModificationAllowedError"));
    expect(e.code).toBe("ReadOnly");
    expect(e.message).toBe(`Can't use "${NAME}": another program is using it.`);
    expect(e.reason).toBe(REASON_LOCKED);
  });
  it("maps a missing file to NotFound with the moved reason", () => {
    const e = writeError(NAME, domError("NotFoundError"));
    expect(e.code).toBe("NotFound");
    expect(e.message).toBe(
      `Can't use "${NAME}": it was moved, renamed or deleted.`,
    );
    expect(e.reason).toBe(REASON_MOVED);
  });
  it("maps anything else to ReadOnly with the not-writable reason", () => {
    const e = writeError(NAME, new Error("disk full"));
    expect(e.code).toBe("ReadOnly");
    expect(e.message).toBe(`Can't use "${NAME}": it can't be changed.`);
    expect(e.reason).toBe(REASON_NOWRITABLE);
  });
});

describe("unkeepableError", () => {
  it("is the §4.4 refusal, verbatim", () => {
    const e = unkeepableError(NAME, "a chart");
    expect(e.code).toBe("SchemaInvalid");
    expect(e.message).toBe(
      `"${NAME}" contains a chart, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    );
    expect(e.reason).toBe(unkeepableReason("a chart"));
  });
});

it("keeps REASON_UNREADABLE verbatim", () => {
  expect(REASON_UNREADABLE).toBe("it isn't a readable Excel file");
});
