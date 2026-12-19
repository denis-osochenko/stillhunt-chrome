import type { SiteAdapter } from "@/sites/types";
import { linkedinAdapter as real } from "@/sites/linkedin/adapter";

const theme =
  (dark: boolean): SiteAdapter["theme"] =>
  () => ({
    dark,
    font: "sans-serif",
    secondaryText: "#666666",
  });

/**
 * Lets src/content tests drive the real LinkedIn adapter without content importing src/sites at runtime.
 * `theme()` is fixed (light) because the real one reads the global document, absent in node tests.
 */
export const linkedinAdapter: SiteAdapter = { ...real, theme: theme(false) };

/** The same adapter on a dark page. */
export const darkLinkedinAdapter: SiteAdapter = {
  ...real,
  theme: theme(true),
};
