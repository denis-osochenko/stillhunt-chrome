// Part names are paths with forward slashes; a browser has no `node:path`.

function normalize(path: string): string {
  const out: string[] = [];
  for (const segment of path.split("/"))
    if (segment === "..") out.pop();
    else if (segment !== "" && segment !== ".") out.push(segment);
  return out.join("/");
}

export const posix = {
  dirname: (p: string): string =>
    p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : ".",
  basename: (p: string): string => p.slice(p.lastIndexOf("/") + 1),
  join: (...parts: string[]): string => normalize(parts.join("/")),
  relative(from: string, to: string): string {
    const a = normalize(from).split("/").filter(Boolean);
    const b = to.split("/");
    let same = 0;
    while (same < a.length && same < b.length - 1 && a[same] === b[same])
      same++;
    return [...a.slice(same).map(() => ".."), ...b.slice(same)].join("/");
  },
};
