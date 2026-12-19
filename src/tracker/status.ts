import { fold } from "./keys";
import { findLabel } from "./labels";
import type {
  LabelDef,
  LocalDate,
  StatusMode,
  StatusTransition,
} from "./types";

const SEPARATOR = /\r\n|[,;\n\r]/;

export function splitStatus(cell: string): string[] {
  return cell
    .split(SEPARATOR)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/** The cell without its last label and the separator before it; never a trailing separator (board HLD §8.2). */
export function dropLastLabel(cell: string): string {
  const t = cell.replace(/[\s,;]+$/, "");
  let at = -1;
  for (const m of t.matchAll(new RegExp(SEPARATOR, "g"))) at = m.index;
  return at < 0 ? "" : t.slice(0, at).replace(/[\s,;]+$/, "");
}

export function chainSeparator(cell: string): ", " | "; " | "\n" {
  for (let i = cell.length - 1; i >= 0; i--) {
    const c = cell[i];
    if (c === ",") return ", ";
    if (c === ";") return "; ";
    if (c === "\n" || c === "\r") return "\n";
  }
  return ", ";
}

export function parseStatus(
  cell: string,
  labels: readonly LabelDef[],
): { chain: string[]; unknown: string[] } {
  const chain: string[] = [];
  const unknown: string[] = [];
  const seen = new Set<string>();
  for (const t of splitStatus(cell)) {
    const known = findLabel(t, labels);
    if (known) {
      chain.push(known.label);
    } else {
      chain.push(t);
      if (!seen.has(fold(t))) {
        seen.add(fold(t));
        unknown.push(t);
      }
    }
  }
  return { chain, unknown };
}

export function formatChain(
  chain: string[],
  sep: ", " | "; " | "\n" = ", ",
): string {
  return chain.join(sep);
}

/** Whether two status chains hold the same labels in order, ignoring case and surrounding space. */
export function sameChain(a: readonly string[], b: readonly string[]): boolean {
  return (
    a.length === b.length && a.every((x, i) => fold(x) === fold(b[i] ?? ""))
  );
}

export function currentLabel(chain: string[]): string | undefined {
  return chain[chain.length - 1];
}

interface TransitionArgs {
  mode: StatusMode;
  cell: string;
  label: string;
  today: LocalDate;
  labels: readonly LabelDef[];
}

export function setStatusTransition(a: TransitionArgs): StatusTransition {
  const label = findLabel(a.label, a.labels)?.label ?? a.label.trim();
  const { chain } = parseStatus(a.cell, a.labels);
  const cur = currentLabel(chain);
  const changed = cur === undefined || fold(cur) !== fold(label);
  const undo: StatusTransition["undo"] =
    a.mode === "single"
      ? { kind: "restore", previousCell: a.cell }
      : { kind: "removeLast", label };
  const newCell = !changed
    ? a.cell
    : a.mode === "single"
      ? label
      : chain.length === 0
        ? label
        : a.cell.replace(/[\s,;]+$/, "") + chainSeparator(a.cell) + label;
  return { changed, newCell, updatedOn: a.today, undo };
}
