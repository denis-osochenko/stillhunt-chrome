/**
 * my-details HLD §8: the one place that writes the clipboard. Looked up at each
 * call, with no fallback; a missing API rejects like a refusal.
 */
export async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}
