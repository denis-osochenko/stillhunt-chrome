import tseslint from "typescript-eslint";
import importX from "eslint-plugin-import-x";
import svelte from "eslint-plugin-svelte";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";

const baseZones = [
  {
    target: "./src/content",
    from: "./src/sites",
    except: ["./types.ts"],
  },
  {
    target: "./src/content",
    from: ["./src/backends", "./src/service"],
  },
  {
    target: "./src/sites",
    from: ["./src/backends", "./src/service"],
  },
  {
    target: "./src/backends",
    from: ["./src/content", "./src/sites", "./src/service", "./src/platform"],
  },
  // excel HLD §10: the two storage backends know nothing of each other.
  { target: "./src/backends/excel", from: "./src/backends/google-sheets" },
  { target: "./src/backends/google-sheets", from: "./src/backends/excel" },
  // Platform is low-level: the tracker's RPC map lives in src/service/contract/tracker-rpc.ts.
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
    target: "./src/entrypoints/*.content.ts",
    from: ["./node_modules/svelte", "./src/ui"],
  },
  // add-page HLD §10: the popup shares nothing with the other pages' UI.
  {
    target: "./src/ui/popup",
    from: ["./src/ui/onboarding", "./src/ui/settings"],
  },
  // board HLD §12: the model is pure — no Svelte, no browser, no platform layer.
  {
    target: "./src/ui/board/model",
    from: [
      "./node_modules/svelte",
      "./node_modules/wxt",
      "./src/platform",
      "./src/backends",
      "./src/ui",
    ],
    except: ["./board/model"],
  },
  // board HLD §12: the board shares nothing with the other pages' UI.
  {
    target: "./src/ui/board",
    from: ["./src/ui/settings", "./src/ui/onboarding", "./src/ui/popup"],
  },
  // board HLD §12: the popup never imports the board or the app shell.
  {
    target: "./src/ui/popup",
    from: ["./src/ui/board", "./src/ui/app"],
  },
  // board HLD §12: only the options entry, the board and the settings view
  // import the app shell; everything else in src is blocked.
  {
    target: [
      "./src/config.ts",
      "./src/errors.ts",
      "./src/content",
      "./src/sites",
      "./src/backends",
      "./src/service",
      "./src/tracker",
      "./src/platform",
      "./src/entrypoints/background.ts",
      "./src/entrypoints/*.content.ts",
      "./src/entrypoints/popup",
      "./src/ui/shared",
      "./src/ui/job-form",
      "./src/ui/onboarding",
      "./src/ui/popup",
      "./src/ui/styles",
    ],
    from: "./src/ui/app",
  },
  // board HLD §12: kit imports nothing from the app shell.
  { target: "./src/ui/kit", from: "./src/ui/app" },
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
      "./src/content",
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
    target: "./src/entrypoints/*.content.ts",
    from: [
      "./src/service/contract/snapshot.ts",
      "./src/service/queue/queue.ts",
    ],
  },
  // picker-client is for the options page; the content script must not pull it in.
  {
    target: "./src/entrypoints/*.content.ts",
    from: "./src/platform/picker-client.ts",
  },
];

const productionZones = [
  // excel HLD §10: the file format knows nothing about trackers.
  {
    target: "./src/backends/excel/ooxml",
    from: "./src",
    except: ["./backends/excel/ooxml"],
  },
  // Pages read the service through service/contract/ only. The worker entrypoint src/entrypoints/background.ts is not a target. Add one line per new page entrypoint.
  {
    target: [
      "./src/ui",
      "./src/entrypoints/options",
      "./src/entrypoints/popup",
      "./src/entrypoints/*.content.ts",
    ],
    from: "./src/service",
    except: ["./contract"],
  },
  // The contract imports nothing from the worker files beside it.
  {
    target: "./src/service/contract",
    from: "./src/service",
    except: ["./contract"],
  },
  // The popup and the board bundle no part of a storage that only Settings or set-up shows (extension points LLD §3).
  {
    target: ["./src/ui/popup", "./src/ui/board"],
    from: ["./src/ui/storage/settings.ts", "./src/ui/storage/setup.ts"],
  },
  // A storage's entry serves every screen, so it imports none of them.
  {
    target: "./src/ui/storage",
    from: [
      "./src/ui/app",
      "./src/ui/board",
      "./src/ui/onboarding",
      "./src/ui/popup",
      "./src/ui/settings",
    ],
  },
  // Parts of the board do not import each other or the board root; they share state/, model/ and shared/. state/ imports no part. Add one name to the parts list per new board part.
  ...["columns", "panel", "toolbar"].map((part) => ({
    target: `./src/ui/board/${part}`,
    from: "./src/ui/board",
    except: [`./${part}`, "./state", "./model", "./shared"],
  })),
  {
    target: "./src/ui/board/state",
    from: "./src/ui/board",
    except: ["./state", "./model", "./shared"],
  },
  // The two parts of Settings do not import each other or the page; they share the files beside it.
  ...[
    ["my-details", "sections"],
    ["sections", "my-details"],
  ].flatMap(([part, other]) =>
    [other, "Settings.svelte"].map((from) => ({
      target: `./src/ui/settings/${part}`,
      from: `./src/ui/settings/${from}`,
    })),
  ),
];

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
      "import-x/no-restricted-paths": ["error", { zones: baseZones }],
    },
  },
  {
    // Production code only: tests may reach past these seams (a board test imports VALIDATORS, a part test mounts the board).
    files: ["src/**"],
    ignores: ["**/*.test.ts"],
    plugins: { "import-x": importX },
    rules: {
      "import-x/no-restricted-paths": [
        "error",
        { zones: [...baseZones, ...productionZones] },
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
    // board HLD §12: the model takes only types from the service.
    files: ["src/ui/board/model/**/*.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/service/*", "**/service/**"],
              allowTypeImports: true,
              message:
                "The board model takes only types from src/service (board HLD §12).",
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
