// Extract the LinkedIn job results column from a saved page into a small test fixture.
// Usage: npm run extract-fixture -- <saved-page.html> <out.html>
//   input:  a saved LinkedIn job search page (keep these in the git-ignored test-data/)
//   output: test/fixtures/linkedin.html
// Only the results column is kept, so private parts of the page (messaging etc.) are left out.
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { Window } from "happy-dom";

const RESULTS =
  '[data-testid="lazy-column"][componentkey="SearchResultsMainContent"]';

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
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error(
      "Usage: npm run extract-fixture -- <saved-page.html> <out.html>",
    );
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
