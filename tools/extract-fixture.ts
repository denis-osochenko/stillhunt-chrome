// Extract the LinkedIn job results column from a saved page into a small test fixture.
// Usage: npm run extract-fixture -- <saved-page.html> [--name <variant>]   (run from the repo root)
//   input:  a saved LinkedIn job search page (keep these in the git-ignored test-data/)
//   output: test/fixtures/linkedin/<variant>.html, "default" when --name is omitted
// Only the results column is kept, so private parts of the page (messaging etc.) are left out.
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { Window } from "happy-dom";

const RESULTS =
  '[data-testid="lazy-column"][componentkey="SearchResultsMainContent"]';
const FIXTURE_DIR = "test/fixtures/linkedin";

/**
 * Output path for a fixture variant. The name is restricted to /^[a-z0-9-]+$/ so the
 * path always stays inside test/fixtures/linkedin/ (no "..", no separators, no case).
 */
export function fixturePath(name = "default"): string {
  if (!/^[a-z0-9-]+$/.test(name))
    throw new Error(`Invalid fixture name "${name}": expected /^[a-z0-9-]+$/`);
  return `${FIXTURE_DIR}/${name}.html`;
}

/** Returns a minimal page holding only the results column (svg contents and img src removed). */
export function extractResults(html: string): string {
  const window = new Window();
  window.document.write(html);
  const document = window.document;
  const container = document.querySelector(RESULTS);
  if (!container) throw new Error("Results column not found");
  for (const svg of container.querySelectorAll("svg"))
    svg.replaceWith(document.createElement("svg"));
  for (const img of container.querySelectorAll("img"))
    img.removeAttribute("src");
  const out = `<!doctype html><html><body>${container.outerHTML}</body></html>\n`;
  window.close();
  return out;
}

function main(): void {
  const args = process.argv.slice(2);
  const positional: string[] = [];
  let name = "default";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--name") name = args[++i] ?? "";
    else positional.push(args[i] ?? "");
  }
  const [input] = positional;
  if (!input) {
    console.error(
      "Usage: npm run extract-fixture -- <saved-page.html> [--name <variant>]",
    );
    process.exit(1);
  }
  let output: string;
  try {
    output = fixturePath(name);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
  try {
    fs.writeFileSync(output, extractResults(fs.readFileSync(input, "utf8")));
  } catch (e) {
    console.error(`${(e as Error).message} in ${input}`);
    process.exit(1);
  }
  console.log(`Wrote ${output} (${fs.statSync(output).size} bytes)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
