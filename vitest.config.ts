import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [
      "**/node_modules/**",
      "**/.svelte-kit/**",
      "**/build/**",
      "**/electron-dist/**",
      "**/dist-release/**",
    ],
  },
});
