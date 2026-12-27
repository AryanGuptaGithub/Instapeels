import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Each file starts its own in-memory MongoDB; run them one at a time
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 180_000,
    env: {
      // MongoDB 8 binaries abort (SIGABRT) on macOS 12; 7.0 runs on macOS 11+
      MONGOMS_VERSION: process.env.MONGOMS_VERSION ?? "7.0.14",
    },
  },
})
