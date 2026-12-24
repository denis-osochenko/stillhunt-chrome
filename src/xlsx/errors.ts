/** Why a package cannot be read (excel LLD §4.2). */
export type XlsxErrorKind =
  "notZip" | "encrypted" | "corrupt" | "tooLarge" | "unsupported";

export class XlsxError extends Error {
  readonly kind: XlsxErrorKind;

  constructor(kind: XlsxErrorKind, message?: string) {
    super(message ?? kind);
    this.name = "XlsxError";
    this.kind = kind;
  }
}
