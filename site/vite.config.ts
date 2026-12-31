import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { googleTag } from "./google-tag";

const root = fileURLToPath(new URL(".", import.meta.url));

// The website: two static pages, built like the Picker page. Its stylesheet imports the
// extension's tokens and font, so there is one copy of each.
export default defineConfig({
  root,
  // Relative asset paths: the site is served from a sub-path (/stillhunt-chrome/).
  base: "./",
  plugins: [googleTag()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL("index.html", import.meta.url)),
        privacy: fileURLToPath(new URL("privacy.html", import.meta.url)),
      },
    },
  },
});
