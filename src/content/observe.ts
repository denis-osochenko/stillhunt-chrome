const OWN = ".sh-reason, .sh-refresh, .sh-date-option";

function isOwnNode(node: Node | null | undefined): boolean {
  const el =
    node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
  return Boolean(el && el.closest(OWN));
}

export interface MutationLike {
  target: Node;
  addedNodes?: Iterable<Node>;
  removedNodes?: Iterable<Node>;
}

/** True when a mutation record only touches nodes the extension itself created. */
export function isOwnMutation(record: MutationLike): boolean {
  if (isOwnNode(record.target)) return true;
  const nodes = [...(record.addedNodes || []), ...(record.removedNodes || [])];
  return nodes.length > 0 && nodes.every(isOwnNode);
}

/** Run fn after ms of quiet, but no later than maxWait after the first pending call. */
export function debounce(
  fn: () => void,
  ms: number,
  maxWait = Infinity,
): (() => void) & { cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let firstCallAt: number | null = null;
  const debounced = (): void => {
    const now = Date.now();
    if (firstCallAt === null) firstCallAt = now;
    clearTimeout(timer);
    const wait = Math.max(0, Math.min(ms, firstCallAt + maxWait - now));
    timer = setTimeout(() => {
      firstCallAt = null;
      fn();
    }, wait);
  };
  debounced.cancel = (): void => {
    clearTimeout(timer);
    firstCallAt = null;
  };
  return debounced;
}
