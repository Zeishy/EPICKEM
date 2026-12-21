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
    // Use threads pool for better performance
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
