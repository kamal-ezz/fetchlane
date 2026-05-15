<script lang="ts">
  import { onMount } from "svelte";
  import { api } from "../api";
  import type { ExtractionResult } from "../types";

  interface Props {
    onProbe: (r: ExtractionResult) => void;
  }
  let { onProbe }: Props = $props();

  const URL_KEY = "fetchlane-url-input";

  let url = $state("");
  let loading = $state(false);
  let error = $state<string | null>(null);
  let hydrated = $state(false);

  onMount(() => {
    url = localStorage.getItem(URL_KEY) ?? "";
    hydrated = true;
  });

  $effect(() => {
    if (!hydrated) return;
    if (url) localStorage.setItem(URL_KEY, url);
    else localStorage.removeItem(URL_KEY);
  });

  async function probe() {
    if (!url.trim()) return;
    loading = true;
    error = null;
    try {
      const r = await api.probeUrl(url.trim());
      onProbe(r);
    } catch (e) {
      error = String(e);
    } finally {
      loading = false;
    }
  }

  function onPaste(e: ClipboardEvent) {
    const text = e.clipboardData?.getData("text")?.trim();
    if (text && /^https?:\/\//.test(text)) {
      // Defer so the input value updates first.
      setTimeout(() => {
        if (url.trim() === text) probe();
      }, 0);
    }
  }
</script>

<div class="url-bar">
  <div class="input-wrap">
    <input
      type="text"
      placeholder="Paste a URL — YouTube, Twitch, Vimeo, TikTok, Twitter/X, …"
      bind:value={url}
      onpaste={onPaste}
      onkeydown={(e) => e.key === "Enter" && probe()}
      disabled={loading}
    />
  </div>
  <button onclick={probe} disabled={loading || !url.trim()}>
    {loading ? "Probing…" : "Probe"}
  </button>
</div>
{#if loading}
  <div class="progress-bar"><div class="progress-fill"></div></div>
{/if}
{#if error}<p class="err">{error}</p>{/if}

<style>
  .url-bar {
    display: flex;
    gap: 0.5rem;
    align-items: stretch;
  }
  .input-wrap {
    position: relative;
    flex: 1;
  }
  input {
    width: 100%;
    box-sizing: border-box;
    padding: 0.6rem 0.8rem;
    font-size: 1rem;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: inherit;
  }
  input:focus {
    outline: none;
    border-color: var(--accent);
  }
  button {
    padding: 0.6rem 1.2rem;
    border-radius: 8px;
    border: none;
    background: var(--accent);
    color: white;
    font-weight: 600;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .progress-bar {
    height: 3px;
    margin-top: 6px;
    border-radius: 2px;
    background: var(--hover);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    width: 40%;
    background: var(--accent);
    border-radius: 2px;
    animation: probe-slide 1.4s ease-in-out infinite;
  }
  @keyframes probe-slide {
    0%   { transform: translateX(-100%); }
    100% { transform: translateX(350%); }
  }
  .err {
    color: var(--danger);
    margin: 0.5rem 0 0;
    font-size: 0.9rem;
  }
</style>
