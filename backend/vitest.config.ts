import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@handover/shared": path.resolve(import.meta.dirname, "../shared/src/index.ts"),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    setupFiles: ["./tests/setup.ts"],
    environment: "node",
    globals: true,
    fileParallelism: false,
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
