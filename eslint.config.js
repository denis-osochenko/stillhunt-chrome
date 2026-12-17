import tseslint from "typescript-eslint";
import importX from "eslint-plugin-import-x";
import svelte from "eslint-plugin-svelte";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";

export default tseslint.config(
  {
    ignores: [
      ".output/**",
      ".wxt/**",
      "coverage/**",
      "node_modules/**",
      ".worktrees/**",
      ".superpowers/**",
      "test-data/**",
      "picker/dist/**",
      "site/dist/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  ...tseslint.configs.strict,
  ...svelte.configs["flat/recommended"],
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
  {
    plugins: { "import-x": importX },
    settings: {
      "import-x/resolver-next": [
        createTypeScriptImportResolver({ project: "./tsconfig.json" }),
      ],
    },
    rules: {
      "import-x/no-restricted-paths": [
        "error",
        {
          zones: [
            {
              target: "./src/core",
              from: "./src/sites",
              except: ["./types.ts"],
            },
            { target: "./src/core", from: ["./src/backends", "./src/service"] },
            {
              target: "./src/sites",
              from: ["./src/backends", "./src/service"],
            },
            {
              target: "./src/backends",
              from: [
                "./src/core",
                "./src/sites",
                "./src/service",
                "./src/platform",
              ],
            },
            // Platform is low-level: the tracker's RPC map lives in src/service/rpc.ts.
            { target: "./src/platform", from: "./src/service" },
            // Sites may not import each other (shared types are fine; the registry is not). Add one line per site folder.
            {
              target: "./src/sites/linkedin",
              from: "./src/sites",
              except: ["./linkedin", "./types.ts"],
            },
            {
              target: "./src/tracker",
              from: "./src",
              except: ["./tracker", "./config.ts", "./entrypoints"],
            },
            { target: "./src/tracker", from: "./src/entrypoints" },
            {
              target: "./src/entrypoints/linkedin.content.ts",
              from: ["./node_modules/svelte", "./src/ui"],
            },
            // add-page HLD §10: the popup shares nothing with the other pages' UI.
            {
              target: "./src/ui/popup",
              from: ["./src/ui/onboarding", "./src/ui/options"],
            },
            // picker/ is a standalone page: it imports nothing from the extension.
            // Only its Vite config may read tools/picker-origins.ts.
            { target: "./picker", from: "./src" },
            {
              target: "./picker",
              from: "./tools",
              except: ["./picker-origins.ts"],
            },
            // The extension may import only picker/src/protocol.ts, and only from picker-client.
            {
              target: "./src",
              from: "./picker",
              except: ["./src/protocol.ts"],
            },
            {
              target: [
                "./src/backends",
                "./src/core",
                "./src/entrypoints",
                "./src/service",
                "./src/sites",
                "./src/tracker",
                "./src/ui",
                "./src/config.ts",
                "./src/errors.ts",
                "./src/platform/auth.ts",
                "./src/platform/install.ts",
                "./src/platform/rpc.ts",
                "./src/platform/storage.ts",
              ],
              from: "./picker",
            },
            // The content script sees sh:page only, never the full snapshot or the queue.
            {
              target: "./src/entrypoints/linkedin.content.ts",
              from: ["./src/service/snapshot.ts", "./src/service/queue.ts"],
            },
            // picker-client is for the options page; the content script must not pull it in.
            {
              target: "./src/entrypoints/linkedin.content.ts",
              from: "./src/platform/picker-client.ts",
            },
          ],
        },
      ],
    },
  },
  {
    // Test code lives in *.test.ts files and in test/; production code never imports it.
    files: ["src/**"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["vitest", "vitest/*", "@testing-library/*", "**/test/**"],
              message: "Test code belongs in *.test.ts or test/.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["picker/**/*.{js,ts}"],
    languageOptions: {
      globals: Object.fromEntries(
        ["window", "document", "console", "URL", "MessageEvent"].map((g) => [
          g,
          "readonly",
        ]),
      ),
    },
  },
);
