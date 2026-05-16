// Electron serves the renderer from static files, so keep SvelteKit in SPA mode
// with a fallback to index.html instead of relying on runtime SSR.
// See: https://svelte.dev/docs/kit/single-page-apps
import adapter from "@sveltejs/adapter-static";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter({
      fallback: "index.html",
    }),
    paths: {
      relative: true,
    },
  },
};

export default config;
