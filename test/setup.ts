import { beforeAll, beforeEach } from "vitest";

// With `isolate: false` a worker's happy-dom window survives across test files, so a
// `#board` left behind by one file would make the next file's App render the board
// instead of Settings (its findBy queries then time out at 1 s). Start every test on
// a blank address. Node-environment files have no `location`.
beforeEach(() => {
  if (typeof location !== "undefined") location.hash = "";
});

// The page survives too: what the last file left on it is not this file's.
beforeAll(() => {
  if (typeof document !== "undefined") document.body.replaceChildren();
});
