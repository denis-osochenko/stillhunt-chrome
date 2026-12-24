import { defineConfig } from "wxt";
import { resolvePickerUrl } from "./tools/picker-url";
import { checkReleaseEnv, extensionKey, isRelease } from "./tools/release-env";
import { applySiteOrigins } from "./tools/site-permissions";
import { SITES } from "./src/sites/catalog";
import { GOOGLE_SCOPES, PRODUCT_NAME, SITE_URL } from "./src/config";

// WXT loads .env / .env.local into process.env before it evaluates the manifest function.
// A fake client_id keeps CI and fresh checkouts building; Google sign-in only works with a real one.
const PLACEHOLDER_CLIENT_ID = "missing-client-id.apps.googleusercontent.com";

export default defineConfig({
  srcDir: "src",
  // public/ stays at the repo root (WXT default), not under src/.
  publicDir: "public",
  modules: ["@wxt-dev/module-svelte"],
  hooks: {
    // `wxt prepare` (typecheck) never reaches this hook; a production build or zip without an https
    // non-https WXT_PICKER_URL fails here. Unset, dev (`wxt`) uses localhost and a build the published page.
    "build:before": (wxt) => {
      resolvePickerUrl(process.env.WXT_PICKER_URL, wxt.config.command);
      if (isRelease(process.env)) {
        const problems = checkReleaseEnv(process.env);
        if (problems.length)
          throw new Error(`Release build refused:\n- ${problems.join("\n- ")}`);
      }
    },
    // The popup page's <title> would become the tooltip; the product name is the tooltip (add-page HLD §5).
    "build:manifestGenerated": (_wxt, manifest) => {
      if (manifest.action) manifest.action.default_title = PRODUCT_NAME;
      // Site access is optional: granted at runtime. The e2e build keeps it granted up front.
      applySiteOrigins(
        manifest as Parameters<typeof applySiteOrigins>[0],
        SITES.flatMap((s) => s.origins),
        process.env.WXT_E2E_GRANT_SITES === "1",
      );
    },
  },
  manifest: () => {
    // The store assigns the ID of a release build, so a release manifest carries no key.
    const key = extensionKey(process.env);
    return {
      name: `${PRODUCT_NAME} – job search tracker in Excel or Google Sheets`,
      short_name: PRODUCT_NAME,
      description:
        "Organise your job search in an Excel file or Google Sheet you own. Optionally, see each job's status on job sites like LinkedIn.",
      action: { default_title: PRODUCT_NAME },
      // storage.local and storage.sync accept setAccessLevel from Chrome 140 (earlier releases allow it on storage.session only); that is the newest API in use.
      minimum_chrome_version: "140",
      homepage_url: SITE_URL,
      permissions: ["storage", "identity", "activeTab", "scripting"],
      host_permissions: [
        "https://sheets.googleapis.com/*",
        "https://www.googleapis.com/drive/v3/files/*",
      ],
      oauth2: {
        client_id:
          process.env.WXT_GOOGLE_CLIENT_ID?.trim() || PLACEHOLDER_CLIENT_ID,
        scopes: [...GOOGLE_SCOPES],
      },
      ...(key ? { key } : {}),
    };
  },
});
