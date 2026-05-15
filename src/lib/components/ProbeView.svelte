<script lang="ts">
  import type { ExtractionResult, ProbeFormat, Preset, JobSpec } from "../types";
  import { formatBytes, formatDuration } from "../format";
  import { enqueueJob, presets, settings } from "../stores";
  import { presetExtraArgs } from "../preset-args";

  interface Props {
    probe: ExtractionResult;
    onClear: () => void;
  }
  let { probe, onClear }: Props = $props();
  const probeData = $derived(probe.probe);

  type FilterKey = "mp4" | "webm" | "audio" | "small" | "hd";

  let selectedFormat = $state<string>("");
  let downloadAll = $state(true);
  let playlistItems = $state<string>("");
  let sortCol = $state<"default" | "resolution" | "size">("default");
  let sortAsc = $state(false);
  let activeFilters = $state<Set<FilterKey>>(new Set());
  let showTechnical = $state(false);

  const SMALL_SIZE_BYTES = 500 * 1024 * 1024;

  const PRESET_DESCRIPTIONS: Record<string, string> = {
    "best-1080p": "Fast + compatible",
    "audio-mp3": "Extract audio",
    "best": "Highest quality",
  };

  function bestSize(f: { filesize: number | null; filesizeApprox: number | null }) {
    return f.filesize ?? f.filesizeApprox;
  }

  const isNativeExtraction = $derived(probe.backend === "ytdlp");
  const hasResolvedSources = $derived(probe.sources.length > 0);
  const canDownload = $derived(!!probeData && (isNativeExtraction || hasResolvedSources));
  const technicalWarnings = $derived(
    Array.from(new Set(probe.warnings.filter((warning) => warning.trim()))),
  );

  const displayTitle = $derived.by(() => {
    if (probeData?.title?.trim()) return probeData.title.trim();
    return summarizeUrl(probe.requestedUrl);
  });

  const displaySubline = $derived.by(() => {
    if (probeData?.uploader) return probeData.uploader;
    return hostLabel(probe.requestedUrl);
  });

  const resolvedSourceSummary = $derived.by(() => {
    if (!probe.sources.length) return null;
    const kinds = new Set(probe.sources.map((source) => source.kind));
    if (kinds.has("hls")) {
      return probe.sources.length > 1
        ? "Adaptive HLS stream detected with multiple variants."
        : "Adaptive HLS stream detected.";
    }
    if (kinds.has("dash")) {
      return "Adaptive DASH stream detected.";
    }
    return probe.sources.length > 1
      ? `Found ${probe.sources.length} direct stream options.`
      : "Found a direct video stream.";
  });

  const sourceChips = $derived.by(() => {
    const chips: string[] = [];
    const kinds = new Set(probe.sources.map((source) => source.kind));
    if (kinds.has("hls")) chips.push("HLS");
    else if (kinds.has("dash")) chips.push("DASH");
    else if (probe.sources.length) chips.push("Direct");
    if (probe.sources.length) {
      chips.push(
        probe.sources.length === 1
          ? "1 variant"
          : `${probe.sources.length} variants`,
      );
    }
    if (probe.backend === "browser") chips.push("Browser-assisted");
    else chips.push(backendLabel());
    return chips;
  });

  function resHeight(res: string | null): number {
    if (!res) return 0;
    const m = res.match(/\d+x(\d+)/);
    return m ? parseInt(m[1]) : 0;
  }

  function hasVideo(f: ProbeFormat) {
    return !!(f.vcodec && f.vcodec !== "none");
  }
  function hasAudio(f: ProbeFormat) {
    return !!(f.acodec && f.acodec !== "none");
  }

  function vcodecShort(f: ProbeFormat): string | null {
    if (!hasVideo(f)) return null;
    const v = f.vcodec!.split(".")[0].toLowerCase();
    if (v.startsWith("avc") || v === "h264") return "H264";
    if (v.startsWith("hev") || v === "h265") return "H265";
    if (v.startsWith("av0") || v === "av1") return "AV1";
    if (v.startsWith("vp9")) return "VP9";
    if (v.startsWith("vp8")) return "VP8";
    return v.toUpperCase();
  }
  function acodecShort(f: ProbeFormat): string | null {
    if (!hasAudio(f)) return null;
    const a = f.acodec!.split(".")[0].toLowerCase();
    if (a.startsWith("mp4a")) return "AAC";
    if (a.startsWith("opus")) return "Opus";
    if (a.startsWith("vorbis")) return "Vorbis";
    if (a.startsWith("mp3")) return "MP3";
    if (a.startsWith("flac")) return "FLAC";
    return a.toUpperCase();
  }

  function typeLabel(f: ProbeFormat): { container: string; codecs: string } {
    const container = (f.ext ?? "—").toUpperCase();
    const v = vcodecShort(f);
    const a = acodecShort(f);
    let codecs = "";
    if (v && a) codecs = `${v} + ${a}`;
    else codecs = v ?? a ?? "";
    return { container, codecs };
  }

  function qualityLabel(f: ProbeFormat): string {
    if (!hasVideo(f)) return hasAudio(f) ? "Audio" : "—";
    const h = resHeight(f.resolution);
    if (h > 0) return `${h}p`;
    return f.resolution ?? "—";
  }

  function dimensions(f: ProbeFormat): string | null {
    if (!hasVideo(f) || !f.resolution) return null;
    return f.resolution.includes("x") ? f.resolution : null;
  }

  function isCompatible(f: ProbeFormat): boolean {
    const v = vcodecShort(f);
    const a = acodecShort(f);
    return f.ext === "mp4" && v === "H264" && (a === null || a === "AAC");
  }
  function isModernCodec(f: ProbeFormat): boolean {
    const v = vcodecShort(f);
    return v === "AV1" || v === "VP9" || v === "H265";
  }

  function badges(f: ProbeFormat, recommendedId: string | null): string[] {
    const out: string[] = [];
    if (recommendedId && f.formatId === recommendedId) out.push("Recommended");
    if (!hasVideo(f) && hasAudio(f)) {
      out.push("Audio Only");
      return out;
    }
    if (hasVideo(f) && hasAudio(f)) out.push("Audio Included");
    if (isCompatible(f)) out.push("Best Compatibility");
    if (isModernCodec(f)) out.push("Modern Codec");
    const sz = bestSize(f);
    if (sz != null && sz > 0 && sz <= SMALL_SIZE_BYTES && hasVideo(f)) {
      out.push("Small Size");
    }
    return out;
  }

  const visibleFormats = $derived(
    (probeData?.formats ?? []).filter(
      (f) => f.ext !== "mhtml" && (hasVideo(f) || hasAudio(f)),
    ),
  );

  // Heuristic: best combined ≤1080p mp4/H264, fallback to highest combined mp4, fallback to highest combined.
  const recommendedId = $derived.by(() => {
    const combined = visibleFormats.filter((f) => hasVideo(f) && hasAudio(f));
    if (!combined.length) return null;
    const compat1080 = combined
      .filter((f) => isCompatible(f) && resHeight(f.resolution) <= 1080)
      .sort((a, b) => resHeight(b.resolution) - resHeight(a.resolution));
    if (compat1080.length) return compat1080[0].formatId;
    const mp4 = combined
      .filter((f) => f.ext === "mp4")
      .sort((a, b) => resHeight(b.resolution) - resHeight(a.resolution));
    if (mp4.length) return mp4[0].formatId;
    return combined.sort(
      (a, b) => resHeight(b.resolution) - resHeight(a.resolution),
    )[0].formatId;
  });

  function passesFilters(f: ProbeFormat): boolean {
    if (!activeFilters.size) return true;
    if (activeFilters.has("mp4") && f.ext !== "mp4") return false;
    if (activeFilters.has("webm") && f.ext !== "webm") return false;
    if (activeFilters.has("audio") && hasVideo(f)) return false;
    if (activeFilters.has("small")) {
      const sz = bestSize(f);
      if (sz == null || sz > SMALL_SIZE_BYTES) return false;
    }
    if (activeFilters.has("hd") && resHeight(f.resolution) < 1080) return false;
    return true;
  }

  function toggleFilter(k: FilterKey) {
    const next = new Set(activeFilters);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    activeFilters = next;
  }

  function toggleSort(col: "resolution" | "size") {
    if (sortCol === col) sortAsc = !sortAsc;
    else {
      sortCol = col;
      sortAsc = false;
    }
  }

  const sortedFormats = $derived.by(() => {
    const arr = visibleFormats.filter(passesFilters);
    if (sortCol === "default") {
      arr.sort((a, b) => {
        if (recommendedId) {
          if (a.formatId === recommendedId) return -1;
          if (b.formatId === recommendedId) return 1;
        }
        const score = (f: ProbeFormat) =>
          hasVideo(f) && hasAudio(f) ? 0 : hasVideo(f) ? 1 : 2;
        const s = score(a) - score(b);
        if (s !== 0) return s;
        const rh = resHeight(b.resolution) - resHeight(a.resolution);
        if (rh !== 0) return rh;
        return (bestSize(b) ?? 0) - (bestSize(a) ?? 0);
      });
    } else if (sortCol === "resolution") {
      arr.sort((a, b) => {
        const diff = resHeight(b.resolution) - resHeight(a.resolution);
        return sortAsc ? -diff : diff;
      });
    } else {
      arr.sort((a, b) => {
        const diff = (bestSize(b) ?? 0) - (bestSize(a) ?? 0);
        return sortAsc ? -diff : diff;
      });
    }
    return arr;
  });

  function enqueueTargets() {
    if (!probeData) return [];
    const range = playlistItems.trim();
    if (probeData.kind === "playlist" && range) {
      // One job, let yt-dlp filter via --playlist-items.
      return [{ url: probeData.originalUrl, title: probeData.title, range }];
    }
    if (probeData.kind === "playlist" && downloadAll) {
      return probeData.entries.map((e) => ({
        url: e.url,
        title: e.title,
        range: null as string | null,
      }));
    }
    return [{ url: preferredDownloadUrl(), title: probeData.title, range: null }];
  }

  async function enqueueWithPreset(p: Preset) {
    if (!probeData) return;
    const extraArgs = presetExtraArgs(p);
    for (const t of enqueueTargets()) {
      const spec: JobSpec = {
        url: t.url,
        format: probe.backend === "ytdlp" ? p.format : null,
        outputTemplate: p.outputTemplate,
        outputDir: p.outputDir ?? $settings.outputDir,
        presetId: p.id,
        extraArgs,
        title: t.title,
        playlistItems: t.range,
      };
      await enqueueJob(spec);
    }
  }

  async function enqueueWithFormat() {
    if (!selectedFormat || !probeData) return;
    const selectedUrl =
      probe.backend === "ytdlp"
        ? preferredDownloadUrl()
        : (resolvedUrlForFormat(selectedFormat) ?? preferredDownloadUrl());
    for (const t of enqueueTargets()) {
      const spec: JobSpec = {
        url: probeData.kind === "playlist" ? t.url : selectedUrl,
        format: probe.backend === "ytdlp" ? selectedFormat : null,
        outputTemplate: "%(title)s [%(id)s].%(ext)s",
        outputDir: $settings.outputDir,
        presetId: null,
        extraArgs: [],
        title: t.title,
        playlistItems: t.range,
      };
      await enqueueJob(spec);
    }
  }

  const FILTERS: { key: FilterKey; label: string }[] = [
    { key: "mp4", label: "MP4" },
    { key: "webm", label: "WEBM" },
    { key: "audio", label: "Audio only" },
    { key: "small", label: "≤500MB" },
    { key: "hd", label: "1080p+" },
  ];

  function resolvedUrlForFormat(formatId: string): string | null {
    return probe.sources.find((source) => source.formatId === formatId)?.url ?? null;
  }

  function preferredDownloadUrl(): string {
    const fallbackUrl = probeData?.originalUrl ?? probe.requestedUrl;
    return probe.backend === "ytdlp"
      ? fallbackUrl
      : (probe.sources[0]?.url ?? fallbackUrl);
  }

  function hostLabel(value: string): string {
    try {
      return new URL(value).hostname;
    } catch {
      return value;
    }
  }

  function summarizeUrl(value: string): string {
    try {
      const parsed = new URL(value);
      const parts = decodeURIComponent(parsed.pathname)
        .replace(/\/+$/, "")
        .split("/")
        .filter(Boolean);
      let path = parts.at(-1) ?? null;
      if (path && ["watch", "play", "video", "embed"].includes(path.toLowerCase())) {
        path = parts.at(-2) ?? path;
      }
      if (path && path.length <= 90) return path.replace(/[-_]+/g, " ");
      return parsed.hostname;
    } catch {
      return value;
    }
  }

  function displaySourceLabel(url: string): string {
    try {
      const parsed = new URL(url);
      const path = parsed.pathname.split("/").filter(Boolean).slice(-2).join("/");
      return path ? `${parsed.hostname}/${path}` : parsed.hostname;
    } catch {
      return url;
    }
  }

  function backendLabel(): string {
    if (probe.backend === "browser") return "browser assist";
    if (probe.backend === "ajax") return "player handoff";
    if (probe.backend === "generic") return "page source";
    if (probe.backend === "adapter") return "site adapter";
    return "yt-dlp";
  }
</script>

<div class="probe">
  <header class="result-head">
    {#if probeData?.thumbnail}
      <img class="thumb" src={probeData.thumbnail} alt="" />
    {/if}
    <div class="result-title">
      <h2>{displayTitle}</h2>
      <p class="sub">
        {#if displaySubline}{displaySubline}{/if}
        {#if probeData?.kind === "playlist"}
          <span>Playlist</span>
          <span>{probeData.entries.length} items</span>
        {:else if probeData?.duration != null}
          <span>{formatDuration(probeData.duration)}</span>
        {:else}
          <span>{probe.capability.kind}</span>
        {/if}
      </p>
      {#if sourceChips.length}
        <div class="inline-chips" aria-label="Detected stream summary">
          {#each sourceChips as chip}
            <span>{chip}</span>
          {/each}
        </div>
      {/if}
    </div>
    <button class="ghost" onclick={onClear}>Cancel</button>
  </header>

  <section class="capability" aria-label="Probe result">
    <div class="status-row">
      <span class={`status-dot ${probe.capability.kind}`} aria-hidden="true"></span>
      <div>
        <strong>{canDownload ? "Ready to download" : probe.capability.kind}</strong>
        <p>
          {#if resolvedSourceSummary}
            {resolvedSourceSummary}
          {:else if probe.capability.reason}
            {probe.capability.reason}
          {:else if hasResolvedSources}
            Video ready via {backendLabel()}.
          {:else}
            Fetchlane finished checking this URL.
          {/if}
        </p>
      </div>
    </div>

    {#if technicalWarnings.length || hasResolvedSources}
      <details class="technical" bind:open={showTechnical}>
        <summary>{isNativeExtraction ? "Technical details" : "Advanced details"}</summary>
        {#if technicalWarnings.length}
          <ul class="warnings">
            {#each technicalWarnings as warning}
              <li>{warning}</li>
            {/each}
          </ul>
        {/if}
        {#if probe.sources.length}
          <div class="sources">
            {#each probe.sources as source}
              <div class="source-row">
                <span class="source-kind">{source.kind}</span>
                <span class="source-url">{displaySourceLabel(source.url)}</span>
              </div>
            {/each}
          </div>
        {/if}
      </details>
    {/if}
  </section>

  {#if probeData?.kind === "playlist"}
    <label class="checkbox">
      <input type="checkbox" bind:checked={downloadAll} disabled={!!playlistItems.trim()} />
      Download all {probeData.entries.length} items (uncheck to grab the playlist URL only)
    </label>
    <label class="playlist-range">
      Or pick items
      <input
        type="text"
        placeholder="e.g. 1-5,7,10-15"
        bind:value={playlistItems}
      />
      <span class="hint">--playlist-items range; overrides the checkbox above when set.</span>
    </label>
  {/if}

  {#if canDownload}
    <section class="presets">
      <h3>Quick presets</h3>
      <div class="chips">
        {#each $presets as p}
          {@const desc = PRESET_DESCRIPTIONS[p.id]}
          <button
            class="preset"
            onclick={() => enqueueWithPreset(p)}
            title={desc ?? p.name}
          >
            <span class="preset-icon" aria-hidden="true">⚡</span>
            <span class="preset-text">
              <span class="preset-name">{p.name}</span>
              {#if desc}
                <span class="preset-desc">{desc}</span>
              {/if}
            </span>
          </button>
        {/each}
      </div>
    </section>
  {/if}

  {#if probeData?.kind === "video" && visibleFormats.length && isNativeExtraction}
    <section class="formats">
      <div class="formats-header">
        <h3>Or pick a specific format</h3>
        <div class="filter-chips" role="group" aria-label="Filter formats">
          {#each FILTERS as f}
            <button
              class="filter-chip"
              class:active={activeFilters.has(f.key)}
              aria-pressed={activeFilters.has(f.key)}
              onclick={() => toggleFilter(f.key)}
            >
              {f.label}
            </button>
          {/each}
          {#if activeFilters.size}
            <button class="filter-clear" onclick={() => (activeFilters = new Set())}>
              Clear
            </button>
          {/if}
        </div>
      </div>

      <div class="format-list" role="radiogroup" aria-label="Download format">
        <div class="format header">
          <span></span>
          <button
            class="sort-btn"
            class:active={sortCol === "resolution"}
            onclick={() => toggleSort("resolution")}
          >
            Quality<span class="sort-arrow"
              >{sortCol === "resolution" ? (sortAsc ? "↑" : "↓") : "↕"}</span
            >
          </button>
          <span>Type</span>
          <span>Details</span>
          <button
            class="sort-btn align-right"
            class:active={sortCol === "size"}
            onclick={() => toggleSort("size")}
          >
            Size<span class="sort-arrow"
              >{sortCol === "size" ? (sortAsc ? "↑" : "↓") : "↕"}</span
            >
          </button>
        </div>

        {#if !sortedFormats.length}
          <div class="empty">No formats match the current filters.</div>
        {/if}

        {#each sortedFormats.slice(0, 30) as f (f.formatId)}
          {@const t = typeLabel(f)}
          {@const dim = dimensions(f)}
          {@const tags = badges(f, recommendedId)}
          {@const isSel = selectedFormat === f.formatId}
          <label
            class="format row"
            class:selected={isSel}
            class:recommended={f.formatId === recommendedId}
          >
            <input
              type="radio"
              name="fmt"
              value={f.formatId}
              bind:group={selectedFormat}
            />
            <span class="quality">
              <span class="quality-label">{qualityLabel(f)}</span>
              {#if dim}
                <span class="quality-dim">{dim}</span>
              {/if}
            </span>
            <span class="type">
              <span class="type-container">{t.container}</span>
              {#if t.codecs}
                <span class="type-codecs" title={`${f.vcodec ?? ""} ${f.acodec ?? ""}`.trim()}
                  >• {t.codecs}</span
                >
              {/if}
            </span>
            <span class="badges">
              {#each tags as tag}
                <span class="badge badge-{tag.toLowerCase().replace(/\s+/g, '-')}">{tag}</span>
              {/each}
              {#if f.note}
                <span class="note">{f.note}</span>
              {/if}
            </span>
            <span class="size">{formatBytes(bestSize(f))}</span>
          </label>
        {/each}
      </div>

      <button class="primary" onclick={enqueueWithFormat} disabled={!selectedFormat}>
        Download selected format
      </button>
    </section>
  {/if}
</div>

<style>
  .probe {
    margin-top: 1.35rem;
  }
  .result-head {
    display: flex;
    align-items: center;
    gap: 0.9rem;
    min-width: 0;
  }
  .thumb {
    width: 84px;
    height: 48px;
    object-fit: cover;
    border-radius: 6px;
    flex-shrink: 0;
    border: 1px solid var(--border);
  }
  .result-title {
    flex: 1;
    min-width: 0;
  }
  h2 {
    margin: 0 0 0.3rem;
    font-size: 1.25rem;
    letter-spacing: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  h3 {
    margin: 1rem 0 0.5rem;
    font-size: 0.85rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--muted);
  }
  .sub {
    margin: 0;
    color: var(--muted);
    font-size: 0.9rem;
    display: flex;
    align-items: center;
    gap: 0.45rem;
    flex-wrap: wrap;
  }
  .sub span::before {
    content: "•";
    margin-right: 0.45rem;
    color: color-mix(in srgb, var(--muted) 70%, transparent);
  }
  .inline-chips {
    display: flex;
    gap: 0.4rem;
    flex-wrap: wrap;
    margin-top: 0.65rem;
  }
  .inline-chips span {
    padding: 0.18rem 0.55rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--hover) 75%, transparent);
    color: var(--muted);
    font-size: 0.74rem;
    font-weight: 650;
  }
  .capability {
    margin-top: 1rem;
    border-top: 1px solid var(--border);
  }
  .status-row {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.95rem 0;
    border-bottom: 1px solid var(--border);
  }
  .status-row > div {
    min-width: 0;
    flex: 1;
  }
  .status-row strong {
    display: block;
    font-size: 0.95rem;
    margin-bottom: 0.18rem;
  }
  .status-row p {
    margin: 0;
    color: var(--muted);
    font-size: 0.84rem;
  }
  .status-dot {
    width: 0.62rem;
    height: 0.62rem;
    border-radius: 999px;
    background: var(--muted);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--muted) 12%, transparent);
    flex-shrink: 0;
  }
  .status-dot.supported {
    background: var(--ok);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 14%, transparent);
  }
  .status-dot.fallback {
    background: var(--warn);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--warn) 14%, transparent);
  }
  .status-dot.unsupported,
  .status-dot.blocked,
  .status-dot.drm,
  .status-dot.auth {
    background: var(--danger);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--danger) 14%, transparent);
  }
  .warnings {
    margin: 0.55rem 0 0;
    padding-left: 1.1rem;
    color: var(--muted);
    font-size: 0.82rem;
  }
  .technical {
    padding: 0.75rem 0 0;
  }
  .technical summary {
    cursor: pointer;
    color: var(--muted);
    font-size: 0.82rem;
    user-select: none;
    list-style: none;
  }
  .technical summary::-webkit-details-marker {
    display: none;
  }
  .technical summary::before {
    content: "▸";
    display: inline-block;
    margin-right: 0.4rem;
    transition: transform 120ms ease;
  }
  .technical[open] summary::before {
    transform: rotate(90deg);
  }
  .sources {
    margin-top: 0.7rem;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .source-row {
    display: flex;
    gap: 0.55rem;
    align-items: flex-start;
    flex-wrap: wrap;
  }
  .source-kind {
    padding: 0.14rem 0.45rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    font-size: 0.68rem;
    font-weight: 700;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .source-url {
    flex: 1;
    min-width: 0;
    font-size: 0.76rem;
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .checkbox {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    margin-top: 0.75rem;
    color: var(--muted);
    font-size: 0.9rem;
  }
  .playlist-range {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.4rem;
    color: var(--muted);
    font-size: 0.85rem;
    flex-wrap: wrap;
  }
  .playlist-range input {
    flex: 0 0 220px;
    padding: 0.35rem 0.55rem;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: inherit;
  }
  .playlist-range .hint {
    font-size: 0.75rem;
    flex-basis: 100%;
  }

  /* Quick presets */
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .preset {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.55rem 0.95rem;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: inherit;
    cursor: pointer;
    font-size: 0.9rem;
    text-align: left;
    transition: border-color 120ms, background 120ms, transform 120ms;
  }
  .preset:hover {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--input-bg));
  }
  .preset:active {
    transform: translateY(1px);
  }
  .preset-icon {
    font-size: 1rem;
  }
  .preset-text {
    display: flex;
    flex-direction: column;
    line-height: 1.15;
  }
  .preset-name {
    font-weight: 600;
  }
  .preset-desc {
    font-size: 0.75rem;
    color: var(--muted);
  }

  @media (max-width: 720px) {
    .result-head,
    .status-row {
      align-items: flex-start;
    }
    .status-row {
      flex-wrap: wrap;
    }
  }

  /* Formats header / filters */
  .formats-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    margin-top: 0.5rem;
  }
  .formats-header h3 {
    margin: 0;
  }
  .filter-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    align-items: center;
  }
  .filter-chip {
    padding: 0.3rem 0.7rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--muted);
    cursor: pointer;
    font-size: 0.78rem;
    transition: all 120ms;
  }
  .filter-chip:hover {
    color: inherit;
    border-color: var(--accent);
  }
  .filter-chip.active {
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }
  .filter-clear {
    background: transparent;
    border: none;
    color: var(--muted);
    font-size: 0.78rem;
    cursor: pointer;
    padding: 0.3rem 0.5rem;
  }
  .filter-clear:hover {
    color: var(--accent);
  }

  /* Format list / table */
  .format-list {
    display: flex;
    flex-direction: column;
    max-height: 380px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: 10px;
    margin-bottom: 0.75rem;
    margin-top: 0.5rem;
    scrollbar-gutter: stable;
    background: var(--input-bg);
  }
  .empty {
    padding: 1.5rem;
    text-align: center;
    color: var(--muted);
    font-size: 0.85rem;
  }

  .format {
    display: grid;
    grid-template-columns: 1.25rem 5rem 9rem minmax(0, 1fr) auto;
    gap: 0.85rem;
    padding: 0.65rem 0.85rem;
    cursor: pointer;
    font-size: 0.85rem;
    align-items: center;
    border-left: 3px solid transparent;
    border-bottom: 1px solid var(--border);
  }
  .format:last-child {
    border-bottom: none;
  }

  .format.header {
    cursor: default;
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--muted);
    padding-top: 0.6rem;
    padding-bottom: 0.6rem;
    background: var(--panel);
    position: sticky;
    top: 0;
    z-index: 1;
    border-left: 3px solid transparent;
  }
  .format.header:hover {
    background: var(--panel);
  }
  .sort-btn {
    background: none;
    border: none;
    padding: 0;
    font: inherit;
    color: inherit;
    cursor: pointer;
    text-align: left;
    text-transform: inherit;
    letter-spacing: inherit;
    display: inline-flex;
    align-items: center;
    gap: 0.3em;
  }
  .sort-btn.align-right {
    justify-content: flex-end;
    text-align: right;
  }
  .sort-arrow {
    font-size: 0.85em;
    opacity: 0.7;
  }
  .sort-btn:hover,
  .sort-btn.active {
    color: var(--accent);
  }

  .format.row:hover {
    background: var(--hover);
  }
  .format.selected {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    border-left-color: var(--accent);
  }
  .format input {
    margin: 0;
    accent-color: var(--accent);
  }

  /* Quality column — main visual anchor */
  .quality {
    display: flex;
    flex-direction: column;
    line-height: 1.15;
  }
  .quality-label {
    font-size: 1rem;
    font-weight: 700;
    letter-spacing: -0.01em;
  }
  .quality-dim {
    font-size: 0.7rem;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }

  /* Type column */
  .type {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    align-items: baseline;
    min-width: 0;
  }
  .type-container {
    font-weight: 600;
    font-size: 0.8rem;
    letter-spacing: 0.02em;
  }
  .type-codecs {
    color: var(--muted);
    font-size: 0.78rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Badges */
  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    align-items: center;
    min-width: 0;
  }
  .badge {
    display: inline-block;
    padding: 0.15rem 0.5rem;
    border-radius: 999px;
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    border: 1px solid var(--border);
    color: var(--muted);
    background: transparent;
    white-space: nowrap;
  }
  .badge-recommended {
    color: var(--accent);
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  .badge-best-compatibility {
    color: #34d399;
    border-color: color-mix(in srgb, #34d399 50%, var(--border));
    background: color-mix(in srgb, #34d399 12%, transparent);
  }
  .badge-modern-codec {
    color: #f472b6;
    border-color: color-mix(in srgb, #f472b6 50%, var(--border));
    background: color-mix(in srgb, #f472b6 12%, transparent);
  }
  .badge-small-size {
    color: #fbbf24;
    border-color: color-mix(in srgb, #fbbf24 50%, var(--border));
    background: color-mix(in srgb, #fbbf24 12%, transparent);
  }
  .badge-audio-only {
    color: #60a5fa;
    border-color: color-mix(in srgb, #60a5fa 50%, var(--border));
    background: color-mix(in srgb, #60a5fa 12%, transparent);
  }
  .badge-audio-included {
    color: var(--muted);
  }

  .note {
    color: var(--muted);
    font-size: 0.72rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 16ch;
  }

  .size {
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .format.selected .size,
  .format.row:hover .size {
    color: inherit;
  }

  button.primary {
    padding: 0.6rem 1.2rem;
    background: var(--accent);
    color: white;
    border: none;
    border-radius: 8px;
    font-weight: 600;
    cursor: pointer;
  }
  button.primary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  button.ghost {
    background: transparent;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 0.4rem 0.8rem;
    color: var(--muted);
    cursor: pointer;
  }

  /* Mobile / narrow screens — switch to card layout */
  @media (max-width: 640px) {
    .format-list {
      max-height: 60vh;
      background: transparent;
      border: none;
      gap: 0.5rem;
    }
    .format.header {
      display: none;
    }
    .format {
      grid-template-columns: 1.25rem 1fr auto;
      grid-template-areas:
        "radio quality size"
        "radio type    type"
        "radio badges  badges";
      gap: 0.4rem 0.75rem;
      padding: 0.75rem 0.85rem;
      border: 1px solid var(--border);
      border-left-width: 3px;
      border-radius: 10px;
      background: var(--input-bg);
    }
    .format input {
      grid-area: radio;
      align-self: center;
    }
    .quality {
      grid-area: quality;
      flex-direction: row;
      align-items: baseline;
      gap: 0.5rem;
    }
    .quality-label {
      font-size: 1.05rem;
    }
    .type {
      grid-area: type;
    }
    .badges {
      grid-area: badges;
    }
    .size {
      grid-area: size;
      align-self: center;
      font-weight: 600;
      color: inherit;
    }
  }
</style>
