import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ESLint } from "eslint";
import { must } from "../helpers/must";
import fs from "node:fs";
import path from "node:path";

const cwd = path.resolve(__dirname, "../..");
const eslint = new ESLint({
  cwd,
  overrideConfigFile: path.join(cwd, "eslint.config.js"),
});

async function zoneErrors(filePath: string, code: string): Promise<number> {
  const [res] = await eslint.lintText(code, {
    filePath: path.join(cwd, filePath),
  });
  return must(res).messages.filter(
    (m) => m.ruleId === "import-x/no-restricted-paths",
  ).length;
}

async function testImportErrors(
  filePath: string,
  code: string,
): Promise<number> {
  const [res] = await eslint.lintText(code, {
    filePath: path.join(cwd, filePath),
  });
  return must(res).messages.filter((m) => m.ruleId === "no-restricted-imports")
    .length;
}

async function serviceImportErrors(
  filePath: string,
  code: string,
): Promise<number> {
  const [res] = await eslint.lintText(code, {
    filePath: path.join(cwd, filePath),
  });
  return must(res).messages.filter(
    (m) => m.ruleId === "@typescript-eslint/no-restricted-imports",
  ).length;
}

// Import targets must exist for the resolver, so create temporary stub modules.
const stubs = [
  "src/content/mod.ts",
  "src/sites/linkedin/mod.ts",
  "src/sites/other/mod.ts",
  "src/backends/mod.ts",
  "src/backends/google-sheets/mod.ts",
  "src/backends/excel/mod.ts",
  "src/backends/excel/ooxml/mod.ts",
  "src/service/mod.ts",
  "src/platform/mod.ts",
  "picker/src/protocol.ts",
  "picker/src/handshake.ts",
  "src/tracker/b.ts",
  "src/entrypoints/background.ts",
  "node_modules/svelte/index.js",
];
const created: string[] = [];
beforeAll(() => {
  for (const rel of stubs) {
    const p = path.join(cwd, rel);
    if (fs.existsSync(p)) continue;
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, "export {};\n");
    created.push(p);
  }
});
afterAll(() => {
  for (const p of created) fs.rmSync(p, { force: true });
  for (const p of created) {
    for (
      let d = path.dirname(p);
      d.startsWith(path.join(cwd, "src")) || /node_modules\/svelte$/.test(d);
      d = path.dirname(d)
    ) {
      try {
        fs.rmdirSync(d);
      } catch {
        break;
      }
    }
  }
});

describe("import zones", () => {
  it("content may not import sites, backends or service", async () => {
    expect(
      await zoneErrors(
        "src/content/a.ts",
        "import '../tracker/b';\nexport {};",
      ),
    ).toBe(0);
    expect(
      await zoneErrors("src/content/a.ts", "import '../sites/linkedin/mod';"),
    ).toBe(1);
    expect(
      await zoneErrors("src/content/a.ts", "import '../backends/mod';"),
    ).toBe(1);
    expect(
      await zoneErrors("src/content/a.ts", "import '../service/mod';"),
    ).toBe(1);
  });

  it("content may import only the sites types module", async () => {
    expect(
      await zoneErrors("src/content/a.ts", "import '../sites/types';"),
    ).toBe(0);
    expect(
      await zoneErrors("src/content/a.ts", "import '../sites/registry';"),
    ).toBe(1);
  });

  it("sites (including nested files) may not import backends or service", async () => {
    expect(
      await zoneErrors(
        "src/sites/linkedin/a.ts",
        "import '../../backends/mod';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/sites/linkedin/deep/a.ts",
        "import '../../../service/mod';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/sites/linkedin/a.ts",
        "import '../../content/mod';",
      ),
    ).toBe(0);
  });

  it("the two storage backends may not import each other", async () => {
    expect(
      await zoneErrors(
        "src/backends/excel/a.ts",
        "import '../google-sheets/mod';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/backends/google-sheets/a.ts",
        "import '../excel/mod';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors("src/backends/excel/a.ts", "import './ooxml/mod';"),
    ).toBe(0);
  });

  it("the file format code imports nothing from outside its folder", async () => {
    const file = "src/backends/excel/ooxml/a.ts";
    expect(await zoneErrors(file, "import './mod';")).toBe(0);
    expect(await zoneErrors(file, "import '../mod';")).toBe(1);
    expect(await zoneErrors(file, "import '../../../tracker/b';")).toBe(1);
  });

  it("a site may not import another site but may import itself", async () => {
    expect(
      await zoneErrors("src/sites/linkedin/a.ts", "import '../other/mod';"),
    ).toBe(1);
    expect(await zoneErrors("src/sites/linkedin/a.ts", "import './mod';")).toBe(
      0,
    );
  });

  it("a site may import the shared types but not the registry", async () => {
    expect(
      await zoneErrors("src/sites/linkedin/a.ts", "import '../types';"),
    ).toBe(0);
    expect(
      await zoneErrors("src/sites/linkedin/a.ts", "import '../registry';"),
    ).toBe(1);
  });

  it("tracker may import only itself and src/config.ts", async () => {
    expect(await zoneErrors("src/tracker/a.ts", "import '../config';")).toBe(0);
    expect(await zoneErrors("src/tracker/a.ts", "import './b';")).toBe(0);
    expect(
      await zoneErrors("src/tracker/a.ts", "import '../backends/mod';"),
    ).toBe(1);
  });

  it("tracker may not import from entrypoints", async () => {
    expect(
      await zoneErrors(
        "src/tracker/a.ts",
        "import '../../src/entrypoints/background';",
      ),
    ).toBe(1);
  });

  it("backends may not import platform", async () => {
    expect(
      await zoneErrors(
        "src/backends/google-sheets/a.ts",
        "import '../../platform/mod';",
      ),
    ).toBe(1);
  });

  it("backends may import tracker and config but not content, sites or service", async () => {
    expect(
      await zoneErrors(
        "src/backends/a.ts",
        "import '../tracker/b';\nimport '../config';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors("src/backends/a.ts", "import '../content/mod';"),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/backends/google-sheets/a.ts",
        "import '../../sites/linkedin/mod';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors("src/backends/a.ts", "import '../service/mod';"),
    ).toBe(1);
  });

  it("platform may import backends and config but not service", async () => {
    expect(
      await zoneErrors(
        "src/platform/a.ts",
        "import '../backends/mod';\nimport '../config';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors("src/platform/a.ts", "import '../service/mod';"),
    ).toBe(1);
  });

  it("linkedin content script may not import svelte", async () => {
    expect(
      await zoneErrors(
        "src/entrypoints/linkedin.content.ts",
        "import '../config';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/entrypoints/linkedin.content.ts",
        "import 'svelte';",
      ),
    ).toBe(1);
  });

  it("every content script is held to the no-Svelte, no-UI zone", async () => {
    const made = "src/entrypoints/another-site.content.ts";
    expect(await zoneErrors(made, "import '../config';")).toBe(0);
    expect(await zoneErrors(made, "import 'svelte';")).toBe(1);
    expect(await zoneErrors(made, "import '../ui/shared/error-text';")).toBe(1);
  });

  it("the popup may not import the onboarding or settings UI", async () => {
    for (const mod of [
      "onboarding/flag",
      "settings/outcome",
      "settings/Settings.svelte",
    ])
      expect(
        await zoneErrors(
          "src/ui/popup/controller.svelte.ts",
          `import '../${mod}';`,
        ),
      ).toBe(1);
    expect(
      await zoneErrors(
        "src/ui/popup/controller.svelte.ts",
        "import '../shared/error-text';",
      ),
    ).toBe(0);
  });

  it("the board model imports only tracker, service and itself", async () => {
    expect(
      await zoneErrors("src/ui/board/model/a.ts", "import './types';"),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/ui/board/model/a.ts",
        "import '../../../tracker/b';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/ui/board/model/a.ts",
        "import '../../../service/contract/snapshot';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors("src/ui/board/model/a.ts", "import 'svelte';"),
    ).toBe(1);
    expect(
      await zoneErrors("src/ui/board/model/a.ts", "import 'wxt/browser';"),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/ui/board/model/a.ts",
        "import '../../../platform/mod';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/ui/board/model/a.ts",
        "import '../../../backends/mod';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/ui/board/model/a.ts",
        "import '../../kit/tone-style';",
      ),
    ).toBe(1);
  });

  it("the board UI may not import the settings, onboarding or popup UI", async () => {
    for (const mod of [
      "settings/outcome",
      "settings/Settings.svelte",
      "onboarding/flag",
      "popup/services",
    ])
      expect(await zoneErrors("src/ui/board/a.ts", `import '../${mod}';`)).toBe(
        1,
      );
    expect(
      await zoneErrors("src/ui/board/a.ts", "import '../kit/tone-style';"),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/ui/board/a.ts",
        "import '../job-form/controller.svelte';",
      ),
    ).toBe(0);
  });

  it("the two parts of Settings import neither each other nor the page, only the files beside them", async () => {
    for (const [part, other] of [
      ["my-details", "sections/chain-count"],
      ["sections", "my-details/detail-rows"],
    ]) {
      const file = `src/ui/settings/${part}/a.ts`;
      expect(await zoneErrors(file, "import '../outcome';")).toBe(0);
      expect(await zoneErrors(file, "import '../Settings.svelte';")).toBe(1);
      expect(await zoneErrors(file, `import '../${other}';`)).toBe(1);
    }
  });

  it("the popup and the board may not import what only Settings or set-up shows of a storage", async () => {
    for (const file of ["src/ui/popup/a.ts", "src/ui/board/a.ts"]) {
      expect(await zoneErrors(file, "import '@/ui/storage/settings';")).toBe(1);
      expect(await zoneErrors(file, "import '@/ui/storage/setup';")).toBe(1);
      expect(await zoneErrors(file, "import '@/ui/storage';")).toBe(0);
    }
  });

  it("a storage UI imports no screen", async () => {
    const file = "src/ui/storage/excel/a.ts";
    expect(await zoneErrors(file, "import '../words';")).toBe(0);
    for (const screen of [
      "board/model/search",
      "onboarding/flag",
      "popup/services",
      "settings/outcome",
    ])
      expect(await zoneErrors(file, `import '@/ui/${screen}';`)).toBe(1);
  });

  it("the popup may not import the board or the app UI", async () => {
    expect(
      await zoneErrors(
        "src/ui/popup/controller.svelte.ts",
        "import '../board/model/search';",
      ),
    ).toBe(1);
    // Flagged by both the popup zone and the app zone (board HLD §12).
    expect(
      await zoneErrors(
        "src/ui/popup/controller.svelte.ts",
        "import '../app/router';",
      ),
    ).toBe(2);
  });

  it("only the options entry, the board and the settings view may import src/ui/app", async () => {
    expect(
      await zoneErrors(
        "src/entrypoints/options/a.ts",
        "import '../../ui/app/App.svelte';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/ui/board/a.ts",
        "import '../app/AppHeader.svelte';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors("src/ui/settings/a.ts", "import '../app/App.svelte';"),
    ).toBe(0);
    expect(await zoneErrors("src/ui/app/a.ts", "import './router';")).toBe(0);
    expect(
      await zoneErrors("src/ui/onboarding/a.ts", "import '../app/router';"),
    ).toBe(1);
    expect(
      await zoneErrors("src/service/a.ts", "import '../ui/app/router';"),
    ).toBe(1);
    expect(
      await zoneErrors("src/ui/shared/a.ts", "import '../app/router';"),
    ).toBe(1);
    expect(
      await zoneErrors("src/ui/styles/a.ts", "import '../app/router';"),
    ).toBe(1);
  });

  it("kit may not import anything from src/ui/app", async () => {
    expect(
      await zoneErrors("src/ui/app/a.ts", "import '../kit/Ripples.svelte';"),
    ).toBe(0);
    expect(await zoneErrors("src/ui/kit/a.ts", "import '../app/router';")).toBe(
      1,
    );
    expect(
      await zoneErrors("src/ui/kit/a.ts", "import '../app/App.svelte';"),
    ).toBe(1);
    expect(
      await zoneErrors("src/ui/kit/a.ts", "import '../app/AppHeader.svelte';"),
    ).toBe(1);
  });

  it("pages read the service through its contract only", async () => {
    expect(
      await zoneErrors("src/ui/board/a.ts", "import '@/service/queue/queue';"),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/content/a.ts",
        "import '@/service/tracker-service';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/entrypoints/popup/a.ts",
        "import '@/service/queue/drain';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/ui/board/a.ts",
        "import '@/service/contract/snapshot';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/entrypoints/background.ts",
        "import '@/service/worker';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/ui/board/a.test.ts",
        "import '@/service/queue/published';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/ui/board/a.ts",
        "import '../../service/queue/queue';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/ui/board/a.ts",
        "import '../../service/contract/snapshot';",
      ),
    ).toBe(0);
  });

  it("the contract imports nothing from the worker files", async () => {
    expect(
      await zoneErrors("src/service/contract/a.ts", "import '../queue/queue';"),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/service/contract/a.ts",
        "import '@/service/tracker-service';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors("src/service/contract/a.ts", "import './snapshot';"),
    ).toBe(0);
  });

  it("parts of the board do not import each other", async () => {
    expect(
      await zoneErrors(
        "src/ui/board/columns/a.ts",
        "import '../panel/cell-rules';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/ui/board/columns/a.ts",
        "import '@/ui/board/panel/cell-rules';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/ui/board/state/a.ts",
        "import '../toolbar/count-text';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors("src/ui/board/panel/a.ts", "import '../Board.svelte';"),
    ).toBe(1);
    expect(
      await zoneErrors("src/ui/board/panel/a.ts", "import '../shared/escape';"),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/ui/board/panel/a.test.ts",
        "import '../Board.svelte';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors("src/ui/board/a.ts", "import './panel/cell-rules';"),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/ui/board/panel/a.ts",
        "import '@/ui/board/shared/escape';",
      ),
    ).toBe(0);
  });

  it("linkedin content script may not import the UI", async () => {
    expect(
      await zoneErrors(
        "src/entrypoints/linkedin.content.ts",
        "import '../ui/shared/error-text';",
      ),
    ).toBe(1);
  });

  it("zones still apply inside .svelte files", async () => {
    expect(
      await zoneErrors(
        "src/entrypoints/options/App.svelte",
        "<script lang=\"ts\">\n  import '../../../picker/src/protocol';\n</script>\n",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/entrypoints/options/App.svelte",
        "<script lang=\"ts\">\n  import '../../config';\n</script>\n",
      ),
    ).toBe(0);
  });

  it("the extension may import only picker/src/protocol.ts", async () => {
    expect(
      await zoneErrors(
        "src/platform/picker-client.ts",
        "import '../../picker/src/protocol';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/platform/picker-client.ts",
        "import '../../picker/src/handshake';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/platform/a.ts",
        "import '../../picker/src/handshake';",
      ),
    ).toBe(1);
  });

  it("only picker-client imports the picker protocol", async () => {
    expect(
      await zoneErrors(
        "src/platform/storage.ts",
        "import '../../picker/src/protocol';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/service/a.ts",
        "import '../../picker/src/protocol';",
      ),
    ).toBe(1);
  });

  it("picker may import itself but not src or tools, except its Vite config reading picker-origins", async () => {
    expect(await zoneErrors("picker/src/a.ts", "import './handshake';")).toBe(
      0,
    );
    expect(
      await zoneErrors("picker/src/a.ts", "import '../../src/config';"),
    ).toBe(1);
    expect(
      await zoneErrors(
        "picker/src/a.ts",
        "import '../../src/entrypoints/background';",
      ),
    ).toBe(1);
    expect(
      await zoneErrors("picker/src/a.ts", "import '../../tools/picker-url';"),
    ).toBe(1);
    expect(
      await zoneErrors(
        "picker/vite.config.ts",
        "import '../tools/picker-origins';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors(
        "picker/vite.config.ts",
        "import '../tools/picker-url';",
      ),
    ).toBe(1);
  });

  it("the content script cannot import the full snapshot or the queue", async () => {
    expect(
      await zoneErrors(
        "src/entrypoints/linkedin.content.ts",
        "import '../service/contract/snapshot';",
      ),
    ).toBe(1);
    // Flagged by both this zone and the service contract zone.
    expect(
      await zoneErrors(
        "src/entrypoints/linkedin.content.ts",
        "import '../service/queue/queue';",
      ),
    ).toBe(2);
    expect(
      await zoneErrors(
        "src/entrypoints/linkedin.content.ts",
        "import '../service/contract/page-snapshot';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/entrypoints/options/main.ts",
        "import '../../service/contract/snapshot';",
      ),
    ).toBe(0);
  });

  it("linkedin content script may not import picker-client", async () => {
    expect(
      await zoneErrors(
        "src/entrypoints/linkedin.content.ts",
        "import '../platform/storage';",
      ),
    ).toBe(0);
    expect(
      await zoneErrors(
        "src/entrypoints/linkedin.content.ts",
        "import '../platform/picker-client';",
      ),
    ).toBe(1);
  });
});

describe("test code stays out of production code", () => {
  it("non-test files in src may not import vitest or test/", async () => {
    expect(await testImportErrors("src/content/a.ts", "import 'vitest';")).toBe(
      1,
    );
    expect(
      await testImportErrors(
        "src/entrypoints/a.ts",
        "import '@testing-library/svelte';",
      ),
    ).toBe(1);
    expect(
      await testImportErrors(
        "src/content/a.ts",
        "import '../../test/helpers/must';",
      ),
    ).toBe(1);
  });

  it("test files may import vitest and test/", async () => {
    expect(
      await testImportErrors(
        "src/content/a.test.ts",
        "import 'vitest';\nimport '../../test/helpers/must';",
      ),
    ).toBe(0);
  });
});

async function ruleIds(code: string): Promise<string[]> {
  const results = await eslint.lintText(code, {
    filePath: path.join(cwd, "src/content/strict-probe.ts"),
  });
  return results.flatMap((r) => r.messages.map((m) => m.ruleId ?? ""));
}

describe("the board model takes only types from the service", () => {
  it("a value import from src/service is an error", async () => {
    expect(
      await serviceImportErrors(
        "src/ui/board/model/x.ts",
        'import { failedStore } from "../../../service/queue/published";\nexport const store = failedStore;\n',
      ),
    ).toBe(1);
  });

  it("a type-only import from src/service is allowed", async () => {
    expect(
      await serviceImportErrors(
        "src/ui/board/model/x.ts",
        'import type { TrackerSnapshot } from "../../../service/contract/snapshot";\nexport type Snap = TrackerSnapshot;\n',
      ),
    ).toBe(0);
  });
});

describe("the @/ and @@/ aliases", () => {
  it("zones hold for @/ imports", async () => {
    expect(
      await zoneErrors("src/content/a.ts", "import '@/service/queue/queue';"),
    ).toBe(1);
    expect(
      await zoneErrors(
        "src/ui/popup/a.ts",
        "import '@/ui/board/model/search';",
      ),
    ).toBe(1);
  });

  it("test code stays out of production code through @@/", async () => {
    expect(
      await testImportErrors(
        "src/content/a.ts",
        "import '@@/test/helpers/must';",
      ),
    ).toBe(1);
  });

  it("the board model takes only types from the service through @/", async () => {
    expect(
      await serviceImportErrors(
        "src/ui/board/model/a.ts",
        "import { readSnapshot } from '@/service/contract/snapshot';",
      ),
    ).toBe(1);
  });
});

describe("typescript-eslint strict preset", () => {
  it.each([
    ["@typescript-eslint/no-non-null-assertion", "export const x = [1][0]!;\n"],
  ])("reports %s", async (rule, code) => {
    expect(await ruleIds(code)).toContain(rule);
  });
});
