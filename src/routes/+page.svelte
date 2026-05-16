<script lang="ts">
  import { onMount } from "svelte";
  import UrlBar from "$lib/components/UrlBar.svelte";
  import ProbeView from "$lib/components/ProbeView.svelte";
  import QueueItem from "$lib/components/QueueItem.svelte";
  import SettingsModal from "$lib/components/SettingsModal.svelte";
  import { api, events } from "$lib/api";
  import {
    jobs,
    initJobs,
    settings,
    initSettings,
    initYtdlpStatus,
    removeJob,
    platform as platformStore,
    ytdlpStatus,
  } from "$lib/stores";
  import type { ExtractionResult, JobState, ProbeResult } from "$lib/types";

  let isMaximized = $state(false);
  let platform = $state<NodeJS.Platform>("linux");
  const isMac = $derived(platform === "darwin");

  const PROBE_KEY = "fetchlane-active-probe";
  const VIEW_KEY = "fetchlane-view";
  type View = "download" | "queue";

  let probe = $state<ExtractionResult | null>(null);
  let showSettings = $state(false);
  let filter = $state<"all" | "active" | "done">("all");
  let view = $state<View>("download");

  onMount(async () => {
    await initSettings();
    await initJobs();
    await initYtdlpStatus();
    try {
      const raw = localStorage.getItem(PROBE_KEY);
      if (raw) probe = normalizeStoredProbe(JSON.parse(raw));
    } catch {
      localStorage.removeItem(PROBE_KEY);
    }
    const storedView = localStorage.getItem(VIEW_KEY);
    if (storedView === "download" || storedView === "queue") view = storedView;
    platform = await api.windowPlatform();
    platformStore.set(platform);
    isMaximized = await api.windowIsMaximized();
    events.onMaximized((m) => (isMaximized = m));
  });

  function setView(v: View) {
    view = v;
    localStorage.setItem(VIEW_KEY, v);
  }

  function setProbe(p: ExtractionResult | null) {
    probe = p;
    if (p) localStorage.setItem(PROBE_KEY, JSON.stringify(p));
    else localStorage.removeItem(PROBE_KEY);
  }

  function normalizeStoredProbe(value: unknown): ExtractionResult | null {
    if (!value || typeof value !== "object") return null;
    const maybeExtraction = value as Partial<ExtractionResult>;
    if (maybeExtraction.probe && maybeExtraction.backend) {
      return maybeExtraction as ExtractionResult;
    }
    const legacyProbe = value as ProbeResult;
    return {
      requestedUrl: legacyProbe.originalUrl,
      backend: "ytdlp",
      capability: { kind: "supported", reason: null, backend: "ytdlp" },
      probe: legacyProbe,
      sources: [],
      warnings: [],
    };
  }

  const ordered = $derived(
    [...$jobs.values()].sort((a, b) => {
      const order: JobState[] = [
        "running",
        "pausing",
        "paused",
        "queued",
        "failed",
        "completed",
        "cancelled",
      ];
      return order.indexOf(a.state) - order.indexOf(b.state);
    })
  );

  const filtered = $derived(
    ordered.filter((j) => {
      if (filter === "active")
        return ["running", "pausing", "paused", "queued"].includes(j.state);
      if (filter === "done")
        return ["completed", "failed", "cancelled"].includes(j.state);
      return true;
    })
  );

  const counts = $derived({
    active: ordered.filter((j) =>
      ["running", "pausing", "paused", "queued"].includes(j.state)
    ).length,
    pausable: ordered.filter((j) => ["running", "queued"].includes(j.state))
      .length,
    paused: ordered.filter((j) => j.state === "paused").length,
    done: ordered.filter((j) => j.state === "completed").length,
  });

  function clearDone() {
    for (const j of ordered) {
      if (
        j.state === "completed" ||
        j.state === "failed" ||
        j.state === "cancelled"
      ) {
        // fire-and-forget
        removeJob(j.id);
      }
    }
  }

  function resumePaused() {
    for (const j of ordered) {
      if (j.state === "paused") api.resume(j.id);
    }
  }

  function pauseAll() {
    api.pauseAll();
  }

  const ytdlpLabel = $derived.by(() => {
    const info = $ytdlpStatus.info;
    if (!info) return "yt-dlp";
    return `yt-dlp ${info.version}`;
  });

  const ytdlpTone = $derived.by(() => {
    if ($ytdlpStatus.phase === "error") return "error";
    if ($ytdlpStatus.phase === "updating") return "updating";
    if ($ytdlpStatus.updateAvailable) return "available";
    return "ready";
  });

  const ytdlpHint = $derived.by(() => {
    if ($ytdlpStatus.phase === "checking") return "Checking for updates";
    if ($ytdlpStatus.phase === "updating") return "Updating";
    if ($ytdlpStatus.error) return "Update failed";
    if ($ytdlpStatus.updateAvailable && $ytdlpStatus.latestKnown) {
      return `Update ${$ytdlpStatus.latestKnown}`;
    }
    return "Up to date";
  });
</script>

<div class="app">
  <header class="topbar" class:mac={isMac}>
    <div class="brand">
      <span class="logo" aria-hidden="true">
        <svg viewBox="0 0 512 512" focusable="false">
          <rect width="512" height="512" rx="112" fill="url(#fetchlane-logo-bg)" />
          <rect x="216" y="96" width="80" height="200" rx="20" fill="url(#fetchlane-logo-arrow)" />
          <path d="M128 260h256L256 408z" fill="url(#fetchlane-logo-arrow)" />
          <rect x="128" y="432" width="256" height="32" rx="16" fill="#fff" opacity="0.85" />
          <defs>
            <linearGradient id="fetchlane-logo-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="#6b78ff" />
              <stop offset="100%" stop-color="#3b41a8" />
            </linearGradient>
            <linearGradient id="fetchlane-logo-arrow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#fff" />
              <stop offset="100%" stop-color="#e0e4ff" />
            </linearGradient>
          </defs>
        </svg>
      </span>
      <span>Fetchlane</span>
    </div>
    <div class="status">
      <button
        class={`status-chip ${ytdlpTone}`}
        onclick={() => (showSettings = true)}
        title={$ytdlpStatus.message ?? ytdlpLabel}
      >
        <span class="status-chip-label">{ytdlpLabel}</span>
        <span class="status-chip-meta">{ytdlpHint}</span>
      </button>
      {#if $settings.outputDir}
        <span class="dir" title={$settings.outputDir}>📁 {$settings.outputDir}</span>
      {/if}
      <button class="icon" onclick={() => (showSettings = true)} title="Settings">
        ⚙
      </button>
      {#if !isMac}
        <div class="window-controls">
          <button
            class="wc"
            onclick={() => api.windowMinimize()}
            title="Minimize"
            aria-label="Minimize"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <line x1="0" y1="5" x2="10" y2="5" stroke="currentColor" stroke-width="1" />
            </svg>
          </button>
          <button
            class="wc"
            onclick={() => api.windowToggleMaximize()}
            title={isMaximized ? "Restore" : "Maximize"}
            aria-label={isMaximized ? "Restore" : "Maximize"}
          >
            {#if isMaximized}
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1">
                <rect x="2.5" y="0.5" width="7" height="7" />
                <rect x="0.5" y="2.5" width="7" height="7" fill="var(--panel)" />
              </svg>
            {:else}
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1">
                <rect x="0.5" y="0.5" width="9" height="9" />
              </svg>
            {/if}
          </button>
          <button
            class="wc close"
            onclick={() => api.windowClose()}
            title="Close"
            aria-label="Close"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <line x1="0" y1="0" x2="10" y2="10" stroke="currentColor" stroke-width="1" />
              <line x1="10" y1="0" x2="0" y2="10" stroke="currentColor" stroke-width="1" />
            </svg>
          </button>
        </div>
      {/if}
    </div>
  </header>

  <nav class="view-nav">
    <button
      class="view-tab"
      class:active={view === "download"}
      onclick={() => setView("download")}
    >
      <span class="tab-icon" aria-hidden="true">⬇</span>
      Download
    </button>
    <button
      class="view-tab"
      class:active={view === "queue"}
      onclick={() => setView("queue")}
    >
      <span class="tab-icon" aria-hidden="true">≡</span>
      Queue
      {#if counts.active > 0}
        <span class="badge active-badge">{counts.active}</span>
      {:else if ordered.length > 0}
        <span class="badge">{ordered.length}</span>
      {/if}
    </button>
  </nav>

  <main>
    {#if view === "download"}
      <UrlBar onProbe={(r) => setProbe(r)} />

      {#if probe}
        <ProbeView {probe} onClear={() => setProbe(null)} />
      {/if}

      {#if counts.active > 0}
        <button class="goto-queue" onclick={() => setView("queue")}>
          {counts.active} active download{counts.active === 1 ? "" : "s"} — view queue →
        </button>
      {/if}
    {:else}
      <section class="queue">
        <div class="queue-head">
          <div class="tabs">
            <button class:active={filter === "all"} onclick={() => (filter = "all")}>
              All ({ordered.length})
            </button>
            <button
              class:active={filter === "active"}
              onclick={() => (filter = "active")}
            >
              Active ({counts.active})
            </button>
            <button
              class:active={filter === "done"}
              onclick={() => (filter = "done")}
            >
              Done ({counts.done})
            </button>
          </div>
          <div class="queue-actions">
            {#if counts.done > 0}
              <button class="clear" onclick={clearDone}>Clear finished</button>
            {/if}
            {#if counts.pausable > 0}
              <button class="clear" onclick={pauseAll}>Pause all</button>
            {/if}
            {#if counts.paused > 0}
              <button class="clear" onclick={resumePaused}>Resume paused</button>
            {/if}
          </div>
        </div>

        {#if filtered.length === 0}
          <div class="empty">
            {#if ordered.length === 0}
              No downloads yet. Switch to <button
                class="link"
                onclick={() => setView("download")}>Download</button> to add one.
            {:else}
              Nothing here.
            {/if}
          </div>
        {:else}
          <div class="list">
            {#each filtered as job (job.id)}
              <QueueItem {job} />
            {/each}
          </div>
        {/if}
      </section>
    {/if}
  </main>

  {#if showSettings}
    <SettingsModal onClose={() => (showSettings = false)} />
  {/if}
</div>

<style>
  :global(:root) {
    color-scheme: light dark;
    --bg: #f7f7f8;
    --panel: #ffffff;
    --input-bg: #ffffff;
    --border: #e3e3e8;
    --hover: #f0f0f3;
    --muted: #6b7280;
    --accent: #5b67e0;
    --danger: #e54848;
    --warn: #d97706;
    --ok: #16a34a;
    --text: #1a1a1d;
  }
  @media (prefers-color-scheme: dark) {
    :global(:root) {
      --bg: #1a1a1d;
      --panel: #232328;
      --input-bg: #2a2a30;
      --border: #35353c;
      --hover: #2e2e35;
      --muted: #9ca3af;
      --accent: #818cf8;
      --danger: #f87171;
      --warn: #fbbf24;
      --ok: #4ade80;
      --text: #f0f0f3;
    }
  }
  :global(html), :global(body) {
    margin: 0;
    padding: 0;
    height: 100%;
    overflow: hidden;
    background: var(--bg);
    color: var(--text);
    font-family:
      -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu,
      sans-serif;
    font-size: 14px;
  }
  .app {
    height: 100vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .topbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0.5rem 0.5rem 0.5rem 1rem;
    border-bottom: 1px solid var(--border);
    background: var(--panel);
    -webkit-app-region: drag;
    user-select: none;
    height: 38px;
    box-sizing: border-box;
  }
  .topbar.mac {
    padding-left: 84px;
  }
  .topbar :global(button),
  .topbar :global(input),
  .topbar :global(select),
  .topbar :global(a) {
    -webkit-app-region: no-drag;
  }
  .window-controls {
    display: flex;
    margin-left: 0.25rem;
    -webkit-app-region: no-drag;
  }
  .wc {
    width: 38px;
    height: 30px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: none;
    color: var(--muted);
    cursor: pointer;
    border-radius: 6px;
    padding: 0;
  }
  .wc:hover {
    background: var(--hover);
    color: inherit;
  }
  .wc.close:hover {
    background: #e54848;
    color: #fff;
  }
  .brand {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    font-weight: 700;
    font-size: 1rem;
  }
  .logo {
    width: 1.25rem;
    height: 1.25rem;
    display: inline-flex;
    flex-shrink: 0;
  }
  .logo svg {
    width: 100%;
    height: 100%;
    display: block;
    border-radius: 5px;
  }
  .status {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .dir {
    max-width: 360px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .status-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 0.28rem 0.65rem;
    background: var(--input-bg);
    color: inherit;
    cursor: pointer;
    font: inherit;
  }
  .status-chip:hover {
    background: var(--hover);
  }
  .status-chip-label {
    color: var(--text);
    font-weight: 600;
  }
  .status-chip-meta {
    color: var(--muted);
    font-size: 0.78rem;
  }
  .status-chip.available {
    border-color: color-mix(in srgb, var(--warn) 55%, var(--border));
  }
  .status-chip.updating {
    border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  }
  .status-chip.error {
    border-color: color-mix(in srgb, var(--danger) 60%, var(--border));
  }
  .icon {
    background: transparent;
    border: none;
    font-size: 1.1rem;
    color: inherit;
    cursor: pointer;
    padding: 0.3rem 0.5rem;
    border-radius: 6px;
  }
  .icon:hover {
    background: var(--hover);
  }
  .view-nav {
    display: flex;
    gap: 0.25rem;
    padding: 0.5rem 1rem 0;
    max-width: 900px;
    width: 100%;
    margin: 0 auto;
    box-sizing: border-box;
    border-bottom: 1px solid var(--border);
  }
  .view-tab {
    background: transparent;
    border: none;
    color: var(--muted);
    padding: 0.6rem 1rem;
    cursor: pointer;
    font-size: 0.9rem;
    font-weight: 500;
    border-radius: 6px 6px 0 0;
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
  }
  .view-tab:hover {
    color: inherit;
  }
  .view-tab.active {
    color: var(--accent);
    border-bottom-color: var(--accent);
  }
  .tab-icon {
    font-size: 1rem;
    opacity: 0.85;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 6px;
    border-radius: 9px;
    font-size: 0.7rem;
    font-weight: 700;
    background: var(--hover);
    color: var(--muted);
  }
  .active-badge {
    background: var(--accent);
    color: #fff;
  }
  .goto-queue {
    display: inline-block;
    margin-top: 1rem;
    padding: 0.5rem 0.9rem;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
    border: 1px solid color-mix(in srgb, var(--accent) 50%, var(--border));
    border-radius: 8px;
    cursor: pointer;
    font-size: 0.85rem;
    font-weight: 500;
  }
  .goto-queue:hover {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }
  .link {
    background: none;
    border: none;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
    font: inherit;
    text-decoration: underline;
  }
  main {
    max-width: 900px;
    width: 100%;
    margin: 0 auto;
    padding: 1.25rem;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    box-sizing: border-box;
  }
  .queue {
    margin-top: 0;
  }
  .queue-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
    margin-bottom: 0.5rem;
    padding-bottom: 0.65rem;
    border-bottom: 1px solid var(--border);
  }
  .tabs {
    display: flex;
    gap: 0.25rem;
    flex-wrap: wrap;
  }
  .queue-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.35rem;
    flex: 1 1 220px;
    flex-wrap: wrap;
  }
  .tabs button {
    background: transparent;
    border: none;
    padding: 0.35rem 0.65rem;
    border-radius: 8px;
    cursor: pointer;
    color: var(--muted);
    font-size: 0.9rem;
  }
  .tabs button.active {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--accent);
  }
  .clear {
    min-height: 34px;
    background: transparent;
    border: 1px solid transparent;
    padding: 0.35rem 0.65rem;
    border-radius: 8px;
    cursor: pointer;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .clear:hover {
    background: var(--hover);
    color: inherit;
  }
  .empty {
    text-align: center;
    color: var(--muted);
    padding: 3rem 1rem;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
  }
  .list {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
  }
</style>
