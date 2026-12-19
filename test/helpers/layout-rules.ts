// Pure layout rules over repo-relative paths (forward slashes). No file system
// access: callers pass the file lists.

const TEST_FILE = /\.test\.ts$/;

function folderOf(file: string): string {
  const i = file.lastIndexOf("/");
  return i === -1 ? "" : file.slice(0, i);
}

function baseName(file: string): string {
  const name = file.slice(file.lastIndexOf("/") + 1);
  const dot = name.indexOf(".");
  return dot === -1 ? name : name.slice(0, dot);
}

/** Folders holding more non-test files than `cap(dir)` allows. `files` are repo paths. */
export function oversizedFolders(
  files: readonly string[],
  cap: (dir: string) => number,
): { dir: string; n: number }[] {
  const counts = new Map<string, number>();
  for (const file of files) {
    if (TEST_FILE.test(file)) continue;
    const dir = folderOf(file);
    counts.set(dir, (counts.get(dir) ?? 0) + 1);
  }
  const out: { dir: string; n: number }[] = [];
  for (const [dir, n] of counts) {
    if (n > cap(dir)) out.push({ dir, n });
  }
  return out.sort((a, b) => {
    if (a.dir < b.dir) return -1;
    return a.dir > b.dir ? 1 : 0;
  });
}

/** 12 under src/ui, 20 elsewhere. */
export function folderCap(dir: string): number {
  return dir === "src/ui" || dir.startsWith("src/ui/") ? 12 : 20;
}

/** Test files whose name up to its first dot is not the name up to the first dot of a non-test file in the same folder. */
export function misnamedTests(
  files: readonly string[],
  exempt: ReadonlySet<string>,
): string[] {
  const bases = new Map<string, Set<string>>();
  for (const file of files) {
    if (TEST_FILE.test(file)) continue;
    const dir = folderOf(file);
    let set = bases.get(dir);
    if (!set) {
      set = new Set();
      bases.set(dir, set);
    }
    set.add(baseName(file));
  }
  const out: string[] = [];
  for (const file of files) {
    if (!TEST_FILE.test(file) || exempt.has(file)) continue;
    if (!bases.get(folderOf(file))?.has(baseName(file))) out.push(file);
  }
  return out;
}

/** The unit of a repo path: "src/ui/<x>", "src/ui", "src/<x>", the path itself for a file directly in src/, "test" for test/**. */
export function unitOf(file: string): string {
  const parts = file.split("/");
  const root = parts[0];
  if (root === "test") return "test";
  if (root !== "src") return root ?? file;
  const second = parts[1];
  if (second === undefined) return file;
  if (second === "ui") {
    const sub = parts[2];
    if (sub === undefined || parts.length === 3) return "src/ui";
    return `src/ui/${sub}`;
  }
  return parts.length === 2 ? file : `src/${second}`;
}

/** Number of lines in `text`; a trailing newline does not add one. */
export function lineCount(text: string): number {
  if (text === "") return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/** True when a relative specifier's resolved target is in another unit than its importer. */
export function leavesUnit(importer: string, target: string): boolean {
  return unitOf(importer) !== unitOf(target);
}
