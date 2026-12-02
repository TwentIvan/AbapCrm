import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Come in vite.config.ts e tsconfig.json: i test degli store importano lo schema condiviso.
  resolve: {
    alias: {
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
  },
  test: {
    environment: "node",
    include: ["server/**/*.test.ts"],
  },
});
