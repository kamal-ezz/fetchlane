// Electron serves the renderer from static files, so keep SvelteKit in SPA mode
// with a fallback to index.html instead of relying on runtime SSR.
// See: https://svelte.dev/docs/kit/single-page-apps
export const ssr = false;
