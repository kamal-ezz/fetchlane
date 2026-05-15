<script lang="ts">
  import type { Job } from "../types";
  import { api } from "../api";
  import { removeJob, retryJob, platform } from "../stores";
  import { formatBytes, formatSpeed, formatEta } from "../format";

  const canPause = $derived($platform !== "win32");

  interface Props {
    job: Job;
  }
  let { job }: Props = $props();

  let showLog = $state(false);

  const isActive = $derived(job.state === "running" || job.state === "paused");
  const showBar = $derived(
    isActive || job.state === "completed" || job.state === "queued",
  );
  const percent = $derived.by(() => {
    if (job.state === "completed") return 100;
    const p = job.progress.percent;
    return p == null ? null : Math.max(0, Math.min(100, p));
  });
  const isIndeterminate = $derived(
    job.state === "running" && percent == null,
  );

  async function pause() {
    await api.pause(job.id);
  }
  async function resume() {
    await api.resume(job.id);
  }
  async function cancel() {
    await api.cancel(job.id);
  }
  async function remove() {
    await removeJob(job.id);
  }
  async function retry() {
    await retryJob(job);
  }
  async function play() {
    if (job.outputFile) {
      await api.openPath(job.outputFile);
    }
  }
  async function openFolder() {
    if (job.outputFile) {
      await api.showInFolder(job.outputFile);
    } else if (job.spec.outputDir) {
      await api.openPath(job.spec.outputDir);
    }
  }

  const stateColor = {
    queued: "var(--muted)",
    running: "var(--accent)",
    paused: "var(--warn)",
    completed: "var(--ok)",
    failed: "var(--danger)",
    cancelled: "var(--muted)",
  } as const;
</script>

<div class="item" class:done={job.state === "completed"}>
  <div class="row">
    <div class="title-col">
      <div class="title">{job.spec.title ?? job.spec.url}</div>
      <div class="meta">
        <span class="state" style:color={stateColor[job.state]}>
          ● {job.state}
        </span>
        {#if percent != null && (isActive || job.state === "completed")}
          <span class="pct">{percent.toFixed(percent >= 100 ? 0 : 1)}%</span>
        {/if}
        {#if isActive && job.progress.totalBytes}
          <span>{formatBytes(job.progress.downloadedBytes)} / {formatBytes(job.progress.totalBytes)}</span>
        {/if}
        {#if job.state === "running" && job.progress.speedBps}
          <span>{formatSpeed(job.progress.speedBps)}</span>
        {/if}
        {#if job.state === "running" && job.progress.etaSeconds}
          <span>ETA {formatEta(job.progress.etaSeconds)}</span>
        {/if}
        {#if job.error}
          <span class="err">{job.error}</span>
        {/if}
      </div>
    </div>
    <div class="actions">
      {#if job.state === "running"}
        {#if canPause}
          <button onclick={pause} title="Pause">⏸</button>
        {/if}
        <button onclick={cancel} title="Cancel">✕</button>
      {:else if job.state === "paused"}
        {#if canPause}
          <button onclick={resume} title="Resume">▶</button>
        {/if}
        <button onclick={cancel} title="Cancel">✕</button>
      {:else if job.state === "queued"}
        <button onclick={cancel} title="Remove from queue">✕</button>
      {:else}
        {#if job.state === "failed" || job.state === "cancelled"}
          <button onclick={retry} title="Retry">↻</button>
        {/if}
        {#if job.state === "completed" && job.outputFile}
          <button onclick={play} title="Play">▶</button>
        {/if}
        {#if job.outputFile || job.spec.outputDir}
          <button onclick={openFolder} title="Show in folder">📂</button>
        {/if}
        <button onclick={remove} title="Remove">🗑</button>
      {/if}
      <button class="log-toggle" onclick={() => (showLog = !showLog)} title="Log">
        {showLog ? "▾" : "▸"}
      </button>
    </div>
  </div>

  {#if showBar}
    <div
      class="bar"
      class:indeterminate={isIndeterminate}
      role="progressbar"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={percent ?? undefined}
    >
      <div
        class="fill"
        style:width={isIndeterminate ? "100%" : `${percent ?? 0}%`}
        style:background={stateColor[job.state]}
      ></div>
    </div>
  {/if}

  {#if showLog && job.logTail.length}
    <pre class="log">{job.logTail.slice(-30).join("\n")}</pre>
  {/if}
</div>

<style>
  .item {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 0.75rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .item.done {
    opacity: 0.8;
  }
  .row {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    align-items: flex-start;
  }
  .title-col {
    min-width: 0;
    flex: 1;
  }
  .title {
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    margin-top: 0.2rem;
    display: flex;
    gap: 0.75rem;
    flex-wrap: wrap;
    font-size: 0.85rem;
    color: var(--muted);
  }
  .state {
    font-weight: 500;
  }
  .err {
    color: var(--danger);
  }
  .actions {
    display: flex;
    gap: 0.25rem;
  }
  .actions button {
    background: transparent;
    border: 1px solid var(--border);
    color: inherit;
    width: 32px;
    height: 32px;
    border-radius: 6px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .actions button:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .bar {
    position: relative;
    height: 6px;
    background: var(--hover);
    border-radius: 3px;
    overflow: hidden;
  }
  .fill {
    height: 100%;
    transition: width 0.2s ease;
    border-radius: 3px;
  }
  .bar.indeterminate .fill {
    width: 40% !important;
    animation: indeterminate 1.4s ease-in-out infinite;
    background: linear-gradient(
      90deg,
      transparent,
      var(--accent),
      transparent
    ) !important;
  }
  @keyframes indeterminate {
    0% {
      transform: translateX(-100%);
    }
    100% {
      transform: translateX(350%);
    }
  }
  .pct {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    color: inherit;
  }
  .log {
    background: #000;
    color: #ccc;
    padding: 0.5rem;
    border-radius: 6px;
    font-size: 0.75rem;
    max-height: 180px;
    overflow: auto;
    margin: 0;
  }
</style>
