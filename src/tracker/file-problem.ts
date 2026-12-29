/** What can be wrong with a tracker file, and how it is told to the user (excel HLD §3 X7). */
import { PRODUCT_NAME } from "@/config";

export type FileProblemKind =
  | "missing"
  | "busy"
  | "unwritable"
  | "password"
  | "unreadable"
  | "unkept"
  | "noHeader";

export interface FileProblem {
  kind: FileProblemKind;
  /** Only for `unkept`: the content that cannot be kept, e.g. "a digital signature". */
  what?: string;
}

/** The reason in the notice "Can't use “<name>”: <reason>." (Excel storage PRD §7.2). */
export function reasonOf(p: FileProblem): string {
  switch (p.kind) {
    case "missing":
      return "it was moved, renamed or deleted";
    case "busy":
      return "another program is using it";
    case "unwritable":
      return "it can't be changed";
    case "password":
      return "it has a password";
    case "unreadable":
      return "it isn't a readable Excel file";
    case "unkept":
      return `it contains ${p.what ?? "something"}, which ${PRODUCT_NAME} can't keep safely`;
    case "noHeader":
      return "it has no Company and Title columns";
  }
}

/** Why a picked file cannot be opened, as a full message (Excel storage PRD §4.4). */
export function refusalOf(name: string, p: FileProblem): string {
  switch (p.kind) {
    case "password":
      return `“${name}” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`;
    case "unreadable":
      return `“${name}” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`;
    case "unkept":
      return `“${name}” contains ${p.what ?? "something"}, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`;
    default:
      return `Can't use “${name}”: ${reasonOf(p)}.`;
  }
}
