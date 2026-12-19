import type { SiteAdapter } from "./types";
import { linkedinAdapter } from "./linkedin/adapter";

export const ADAPTERS: readonly SiteAdapter[] = [linkedinAdapter];

export function adapterById(id: string): SiteAdapter | null {
  return ADAPTERS.find((a) => a.id === id) ?? null;
}
