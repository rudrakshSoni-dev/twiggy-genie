import { defineConfig } from "vitest/config";

// PGlite boots a full Postgres in WASM per test file, which can take a few seconds under load.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 30_000 } });
