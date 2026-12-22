import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.ts"],
    // TODO: npm#4828 - rolldown WASI binding broken on Windows with Node 20
    // Once upgraded to Node 22+, can remove pool: "threads", isolate: false, minify: false
    pool: "threads",
    isolate: false,
    minify: false,
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      exclude: ["node_modules/", "dist/"],
    },
  },
  build: {
    minify: false,
    target: "node20",
    rollupOptions: {
      // Disable rolldown bundling on Windows/Node 20
      external: [],
      output: {
        format: "esm",
      },
    },
    commonjsOptions: {
      transformMixedEsModules: true,
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
