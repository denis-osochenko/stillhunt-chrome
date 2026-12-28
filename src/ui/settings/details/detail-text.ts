/** The section's lines and accessible names (my-details PRD §6, §7). */
export const saved = (name: string) => `${name} saved.`;
export const removed = (name: string) => `${name} removed.`;
export const restored = (name: string) => `${name} restored.`;
export const valueLabel = (savedName: string | null) =>
  savedName === null ? "Value" : `${savedName} value`;
export const removeLabel = (name: string) =>
  name === "" ? "Remove new detail" : `Remove ${name}`;
