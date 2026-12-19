import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";

// The default config with files and tests in random order (the seed is in the
// log; replay with --sequence.seed=<n>). Surfaces order-dependent tests that
// share module state under `isolate: false`. Run weekly by scheduled.yml.
export default mergeConfig(
  base,
  defineConfig({
    test: { sequence: { shuffle: { files: true, tests: true } } },
  }),
);
