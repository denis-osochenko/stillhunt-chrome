import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import { resolveAllowedOrigins } from "../tools/picker-origins";

const root = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// The extension origins are injected at build time (never written to a tracked file).
// loadEnv reads .env.local from the repo root; real environment variables win.
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, repoRoot, "");
  return {
    root,
    // Relative asset paths: the page is served from a sub-path (/stillhunt-chrome/picker/).
    base: "./",
    define: {
      __PICKER_ALLOWED_ORIGINS__: JSON.stringify(
        resolveAllowedOrigins(env, command),
      ),
    },
    build: { outDir: "dist", emptyOutDir: true },
  };
});
