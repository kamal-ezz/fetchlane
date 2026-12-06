import { defineConfig } from "vitest/config";
import { fileURLToPath, URL } from "node:url";

const alias = {
  "@": fileURLToPath(new URL("./src/", import.meta.url)),
  "@shared": fileURLToPath(new URL("./electron/shared/", import.meta.url)),
};

const exclude = [
  "**/node_modules/**",
  "**/build/**",
  "**/electron-dist/**",
  "**/dist-release.noindex/**",
];

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "renderer",
          environment: "jsdom",
          // jsdom renders with user-event take seconds when the whole suite
          // shares the CPU; the 5s default fails them on load alone.
          testTimeout: 20_000,
          setupFiles: ["./src/test/setup.ts"],
          include: ["src/test/**/*.{test,spec}.{ts,tsx}"],
          exclude,
        },
      },
      {
        resolve: { alias },
        test: {
          name: "electron",
          environment: "node",
          clearMocks: true,
          include: ["electron/test/**/*.{test,spec}.{ts,tsx}"],
          exclude,
        },
      },
    ],
  },
});
