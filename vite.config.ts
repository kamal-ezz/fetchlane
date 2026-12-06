import { defineConfig } from "vite";
import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ command }) => ({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src/", import.meta.url)),
      "@shared": fileURLToPath(new URL("./electron/shared/", import.meta.url)),
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "development-websocket-csp",
      transformIndexHtml: (html) =>
        command === "serve"
          ? html.replace(
              "connect-src 'self'",
              "connect-src 'self' ws://localhost:1420 ws://127.0.0.1:1420",
            )
          : html,
    },
  ],
  build: {
    outDir: "build",
    emptyOutDir: true,
    chunkSizeWarningLimit: 700,
  },
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    open: false,
  },
}));
