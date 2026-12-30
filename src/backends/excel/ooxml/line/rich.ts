/** Rich text of a string item or a comment, to runs and back. */
import { decodeEscapes, encodeEscapes } from "../strings";
import type { Styles } from "../styles";
import { escape, type El } from "../xml";
import type { Run } from "./line-data";
import { nodeXml } from "./style-node";

/** Phonetic hints are left out. */
export function readRuns(el: El | undefined, styles: Styles): Run[] {
  const runs: Run[] = [];
  for (const child of el?.children ?? []) {
    if (child.name === "t") runs.push({ t: decodeEscapes(child.text) });
    if (child.name !== "r") continue;
    const t = decodeEscapes(
      child
        .all("t")
        .map((x) => x.text)
        .join(""),
    );
    const font = child.child("rPr");
    runs.push(font === undefined ? { t } : { t, font: styles.node(font) });
  }
  return runs.length > 0 ? runs : [{ t: "" }];
}

/** The content of an `is` or `text` element. */
export function runsXml(runs: readonly Run[], p: string): string {
  const text = (t: string): string =>
    `<${p}t xml:space="preserve">${escape(encodeEscapes(t))}</${p}t>`;
  const [first] = runs;
  if (first === undefined) return text("");
  if (runs.length === 1 && first.font === undefined) return text(first.t);
  return runs
    .map(
      (r) =>
        `<${p}r>${r.font === undefined ? "" : nodeXml(r.font, p)}${text(r.t)}</${p}r>`,
    )
    .join("");
}
