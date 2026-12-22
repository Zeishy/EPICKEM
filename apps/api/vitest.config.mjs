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
    // Vitest 5.1.0+ on Node.js 24+ resolves Windows compatibility issues
    // isolate: false is kept as a workaround for TestingModule DI issues with mocked services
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
