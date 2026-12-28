/** Why a workbook cannot be used (excel LLD §3.2). `what` completes "contains <what>, which … can't keep safely". */
export type OoxmlErrorKind = "unreadable" | "password" | "unsupported";

export class OoxmlError extends Error {
  constructor(
    readonly kind: OoxmlErrorKind,
    readonly what?: string,
  ) {
    super(what === undefined ? kind : `${kind}: ${what}`);
    this.name = "OoxmlError";
  }
}

/** The file breaks a rule of its format; `why` is for the log only. */
export const unreadable = (why: string): OoxmlError =>
  new OoxmlError("unreadable", why);

export const unsupported = (what: string): OoxmlError =>
  new OoxmlError("unsupported", what);
