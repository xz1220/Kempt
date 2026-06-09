import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    environmentMatchGlobs: [["test/web/**", "jsdom"]],
    include: ["test/**/*.test.{ts,tsx}"],
    globals: true,
    setupFiles: [],
    testTimeout: 15000,
  },
});
