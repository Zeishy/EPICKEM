import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      exclude: ["node_modules/", "dist/"],
    },
    // Disable bundling to avoid rolldown WASI binding issue on Windows
    deps: {
      inline: true,
      fallbackCJS: true,
    },
    // TODO: Windows developers need to upgrade Node.js to 22+ to use vitest 5.1.0
    // Currently using vitest 4.1.12 as workaround for npm#4828
    // See: https://github.com/npm/cli/issues/4828
    pool: "threads",
    poolOptions: {
      threads: {
        isolate: false,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
