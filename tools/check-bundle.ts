import fs from "node:fs";
import { BUDGET, bundleProblems } from "./bundle-rules.ts";

const FILE = ".output/chrome-mv3/content-scripts/linkedin.js";

if (!fs.existsSync(FILE)) {
  console.error(`check-bundle: ${FILE} not found; run "npm run build" first`);
  process.exit(1);
}
const size = fs.statSync(FILE).size;
console.log(`check-bundle: ${FILE} is ${size} bytes (budget ${BUDGET})`);
const problems = bundleProblems(fs.readFileSync(FILE, "utf8"), size);
for (const p of problems) console.error(`check-bundle: ${p}`);
if (problems.length > 0) process.exit(1);
