<script lang="ts">
  import type { Job } from "../types";
  import { api } from "../api";
  import { removeJob, retryJob } from "../stores";
  import { formatBytes, formatSpeed, formatEta } from "../format";

  interface Props {
    job: Job;
  }
  let { job }: Props = $props();

  let showLog = $state(false);
  let nowMs = $state(Date.now());
  let anchorAtMs = $state(Date.now());
  let lastProgressAtMs = $state(Date.now());

  const isActive = $derived(
    job.state === "running" || job.state === "pausing" || job.state === "paused",
  );
  const displayTotalBytes = $derived(
    job.progress.totalBytes ?? job.progress.totalBytesEstimate,
  );
  const liveSpeedBps = $derived.by(() => {
    const speed = job.progress.speedBps;
    if (job.state !== "running" || speed == null) return speed;
    const idleMs = nowMs - lastProgressAtMs;
    if (idleMs <= 1500) return speed;
    if (idleMs >= 6000) return 0;
    const decay = 1 - (idleMs - 1500) / 4500;
    return Math.max(0, speed * decay);
  });
  const liveDownloadedBytes = $derived.by(() => {
    const downloaded = job.progress.downloadedBytes;
    if (job.state !== "running" || downloaded == null || !liveSpeedBps) {
      return downloaded;
    }
    const projected =
      downloaded + ((nowMs - anchorAtMs) / 1000) * liveSpeedBps;
    const total = displayTotalBytes;
    if (total != null) return Math.max(0, Math.min(total, projected));
    return Math.max(downloaded, projected);
  });
  const liveEtaSeconds = $derived.by(() => {
    const total = displayTotalBytes;
    if (
      job.state === "running" &&
      total != null &&
      liveDownloadedBytes != null &&
      liveSpeedBps &&
      liveSpeedBps > 0
    ) {
      return Math.max(0, (total - liveDownloadedBytes) / liveSpeedBps);
    }
    const eta = job.progress.etaSeconds;
    if (job.state !== "running" || eta == null) return eta;
    return Math.max(0, eta - (nowMs - anchorAtMs) / 1000);
  });
  const percent = $derived.by(() => {
    if (job.state === "completed") return 100;
    const total = displayTotalBytes;
    return total != null && liveDownloadedBytes != null
      ? Math.max(0, Math.min(100, (liveDownloadedBytes / total) * 100))
      : job.progress.percent == null
        ? null
        : Math.max(0, Math.min(100, job.progress.percent));
  });
  const showBar = $derived(
    isActive || job.state === "completed" || job.state === "queued",
  );
  const isIndeterminate = $derived(
    job.state === "running" && percent == null,
  );

  $effect(() => {
    job.progress.downloadedBytes;
    job.progress.totalBytes;
    job.progress.totalBytesEstimate;
    job.progress.speedBps;
    job.progress.etaSeconds;
    job.state;
    const tickAt = Date.now();
    anchorAtMs = tickAt;
    if (job.state === "running") lastProgressAtMs = tickAt;
  });

  $effect(() => {
    if (job.state !== "running") return;
    const timer = window.setInterval(() => {
      nowMs = Date.now();
    }, 120);
    return () => window.clearInterval(timer);
  });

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
    pausing: "var(--warn)",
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
        {#if isActive && displayTotalBytes}
          <span>{formatBytes(liveDownloadedBytes)} / {job.progress.totalBytes ? "" : "~"}{formatBytes(displayTotalBytes)}</span>
        {/if}
        {#if job.state === "running" && liveSpeedBps != null}
          <span>{formatSpeed(liveSpeedBps)}</span>
        {/if}
        {#if job.state === "running" && liveEtaSeconds != null}
          <span>ETA {formatEta(liveEtaSeconds)}</span>
        {/if}
        {#if job.error}
          <span class="err">{job.error}</span>
        {/if}
      </div>
    </div>
    <div class="actions">
      {#if job.state === "running"}
        <button onclick={pause} title="Pause">⏸</button>
        <button onclick={cancel} title="Cancel">✕</button>
      {:else if job.state === "pausing"}
        <button disabled title="Pausing">⏸</button>
        <button onclick={cancel} title="Cancel">✕</button>
      {:else if job.state === "paused"}
        <button onclick={resume} title="Resume">▶</button>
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
    background: transparent;
    border-bottom: 1px solid var(--border);
    padding: 0.85rem 0;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
  }
  .item:last-child {
    border-bottom: none;
  }
  .item.done {
    opacity: 0.72;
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
    font-weight: 600;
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
    border: none;
    color: var(--muted);
    width: 32px;
    height: 32px;
    border-radius: 6px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .actions button:hover {
    background: var(--hover);
    color: var(--accent);
  }
  .bar {
    position: relative;
    height: 4px;
    background: var(--hover);
    border-radius: 999px;
    overflow: hidden;
  }
  .fill {
    height: 100%;
    transition: width 0.2s ease;
    border-radius: 999px;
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
    background: color-mix(in srgb, #000 78%, var(--panel));
    color: #ccc;
    padding: 0.65rem 0.75rem;
    border-radius: 8px;
    font-size: 0.75rem;
    max-height: 180px;
    overflow: auto;
    margin: 0;
  }
</style>
