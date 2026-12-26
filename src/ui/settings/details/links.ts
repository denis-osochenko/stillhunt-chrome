/** Which changes rely on a name that another, still unconfirmed, change gave its row: they fall with it. */
import type { PendingDetail } from "@/service/contract/snapshot";
import {
  addressedName,
  givenName,
  sameName,
  type DetailChange,
} from "@/tracker/details";

/**
 * A change sent from this page that the snapshot may not show yet. It is laid
 * over the list, in order, until a snapshot arrives after its answer.
 */
export interface Sent {
  change: DetailChange;
  /** Answered: the next snapshot speaks for it. */
  answered: boolean;
  /** Refused with the change it cites, whose reason speaks for both. */
  covered?: boolean;
  /** What the changes that fell with this one had carried. */
  later?: Later;
}

export interface Later {
  name?: string;
  value?: string;
  removed?: boolean;
}

/** `change` with its ids, after what is queued and what this page sent: those the sheet may still refuse. */
export function link(
  change: DetailChange,
  queued: readonly PendingDetail[] = [],
  sent: readonly Sent[],
): DetailChange {
  const unconfirmed = [
    ...queued.flatMap((p) => (p.written ? [] : [p.change])),
    ...sent.map((s) => s.change),
  ];
  const from = addressedName(change);
  const source =
    from === null
      ? undefined
      : unconfirmed.reverse().find((c) => {
          const given = givenName(c);
          return given !== null && sameName(given, from);
        });
  return {
    ...change,
    ...(givenName(change) !== null ? { ref: crypto.randomUUID() } : {}),
    ...(source?.ref !== undefined ? { needs: source.ref } : {}),
  };
}

/** The entries of `sent` that fall with `root`, and what they had carried. */
export function dependents(
  root: DetailChange,
  sent: readonly Sent[],
): { entries: Sent[]; later: Later } {
  const refs = new Set(root.ref === undefined ? [] : [root.ref]);
  const entries: Sent[] = [];
  const later: Later = {};
  for (const entry of sent) {
    const c = entry.change;
    if (c.needs === undefined || !refs.has(c.needs)) continue;
    if (c.ref !== undefined) refs.add(c.ref);
    entries.push(entry);
    if (c.kind === "value") later.value = c.value;
    if (c.kind === "rename") later.name = c.to;
    if (c.kind === "remove") later.removed = true;
  }
  return { entries, later };
}
