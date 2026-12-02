import { defineConfig } from "vitest/config";

// Seuls les plugins du site ont des tests : on ne parcourt pas node_modules ni le build.
export default defineConfig({
  test: { include: ["plugins/**/*.test.ts"] },
});
