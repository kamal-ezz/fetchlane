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
  type PlaylistQuality = "best" | "2160" | "1440" | "1080" | "720" | "480" | "360" | "audio";
  type PlaylistType = "mp4" | "webm" | "source" | "mp3" | "m4a";
  type PlaylistMode = "rule" | "preset" | "custom";
  interface PlaylistChoice {
    selected: boolean;
    mode: PlaylistMode;
    quality: PlaylistQuality;
    type: PlaylistType;
    presetId: string;
    customFormat: string;
  }

  let selectedFormat = $state<string>("");
  let playlistChoices = $state<Record<string, PlaylistChoice>>({});
  let playlistStateKey = $state("");
  let bulkQuality = $state<PlaylistQuality>("1080");
  let bulkType = $state<PlaylistType>("mp4");
  let bulkPresetId = $state("");
  let sortCol = $state<"default" | "resolution" | "size">("default");
  let sortAsc = $state(false);
  let activeFilters = $state<Set<FilterKey>>(new Set());
  let showTechnical = $state(false);

  const SMALL_SIZE_BYTES = 500 * 1024 * 1024;

  const PLAYLIST_QUALITIES: { value: PlaylistQuality; label: string }[] = [
    { value: "best", label: "Best" },
    { value: "2160", label: "4K" },
    { value: "1440", label: "1440p" },
    { value: "1080", label: "1080p" },
    { value: "720", label: "720p" },
    { value: "480", label: "480p" },
    { value: "360", label: "360p" },
    { value: "audio", label: "Audio" },
  ];
  const VIDEO_PLAYLIST_QUALITIES = PLAYLIST_QUALITIES.filter(
    (option) => option.value !== "audio",
  );
  const AUDIO_PLAYLIST_QUALITIES = PLAYLIST_QUALITIES.filter(
    (option) => option.value === "audio",
  );

  const PLAYLIST_TYPES: { value: PlaylistType; label: string }[] = [
    { value: "mp4", label: "MP4" },
    { value: "webm", label: "WEBM" },
    { value: "source", label: "Source" },
    { value: "mp3", label: "MP3" },
    { value: "m4a", label: "M4A" },
  ];

  const PRESET_DESCRIPTIONS: Record<string, string> = {
    "best-1080p": "Fast + compatible",
    "best-480p": "Smaller video",
    "best-360p": "Very small video",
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

  $effect(() => {
    if (probeData?.kind !== "playlist") {
      playlistStateKey = "";
      playlistChoices = {};
      return;
    }
    const key = `${probeData.originalUrl}|${probeData.entries.length}`;
    if (key === playlistStateKey) return;
    const next: Record<string, PlaylistChoice> = {};
    probeData.entries.forEach((_, index) => {
      next[playlistKey(index)] = defaultPlaylistChoice();
    });
    playlistStateKey = key;
    playlistChoices = next;
  });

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

  function playlistKey(index: number): string {
    return String(index);
  }

  function defaultPlaylistChoice(): PlaylistChoice {
    return {
      selected: true,
      mode: "rule",
      quality: "1080",
      type: "mp4",
      presetId: "",
      customFormat: "",
    };
  }

  function isAudioPlaylistType(type: PlaylistType): boolean {
    return type === "mp3" || type === "m4a";
  }

  function qualityOptionsForType(type: PlaylistType) {
    return isAudioPlaylistType(type)
      ? AUDIO_PLAYLIST_QUALITIES
      : VIDEO_PLAYLIST_QUALITIES;
  }

  function normalizePlaylistRule(choice: PlaylistChoice): PlaylistChoice {
    if (isAudioPlaylistType(choice.type)) {
      return { ...choice, quality: "audio" };
    }
    if (choice.quality === "audio") {
      return { ...choice, quality: "1080" };
    }
    return choice;
  }

  function choiceAt(index: number): PlaylistChoice {
    return normalizePlaylistRule(
      playlistChoices[playlistKey(index)] ?? defaultPlaylistChoice(),
    );
  }

  function updatePlaylistChoice(index: number, patch: Partial<PlaylistChoice>) {
    const key = playlistKey(index);
    playlistChoices = {
      ...playlistChoices,
      [key]: normalizePlaylistRule({ ...choiceAt(index), ...patch }),
    };
  }

  function setBulkType(type: PlaylistType) {
    bulkType = type;
    if (isAudioPlaylistType(type)) bulkQuality = "audio";
    else if (bulkQuality === "audio") bulkQuality = "1080";
  }

  function setBulkQuality(quality: PlaylistQuality) {
    bulkQuality = isAudioPlaylistType(bulkType) ? "audio" : quality;
  }

  const selectedPlaylistCount = $derived.by(() => {
    if (probeData?.kind !== "playlist") return 0;
    return probeData.entries.filter((_, index) => choiceAt(index).selected).length;
  });

  function setAllPlaylistSelected(selected: boolean) {
    if (probeData?.kind !== "playlist") return;
    const next = { ...playlistChoices };
    probeData.entries.forEach((_, index) => {
      const key = playlistKey(index);
      next[key] = { ...choiceAt(index), selected };
    });
    playlistChoices = next;
  }

  function applyBulkPlaylistRule() {
    if (probeData?.kind !== "playlist") return;
    const next = { ...playlistChoices };
    probeData.entries.forEach((_, index) => {
      const current = choiceAt(index);
      if (!current.selected) return;
      next[playlistKey(index)] = {
        ...current,
        mode: "rule",
        quality: isAudioPlaylistType(bulkType) ? "audio" : bulkQuality,
        type: bulkType,
      };
    });
    playlistChoices = next;
  }

  function applyBulkPlaylistPreset() {
    if (probeData?.kind !== "playlist" || !bulkPresetId) return;
    const next = { ...playlistChoices };
    probeData.entries.forEach((_, index) => {
      const current = choiceAt(index);
      if (!current.selected) return;
      next[playlistKey(index)] = {
        ...current,
        mode: "preset",
        presetId: bulkPresetId,
      };
    });
    playlistChoices = next;
  }

  function formatFromPlaylistRule(choice: PlaylistChoice): {
    format: string;
    extraArgs: string[];
    outputTemplate: string | null;
    presetId: string | null;
  } {
    if (choice.mode === "preset") {
      const preset = $presets.find((p) => p.id === choice.presetId) ?? $presets[0];
      return {
        format: preset?.format ?? "best",
        extraArgs: preset ? presetExtraArgs(preset) : [],
        outputTemplate: preset?.outputTemplate ?? "%(title)s [%(id)s].%(ext)s",
        presetId: preset?.id ?? null,
      };
    }
    if (choice.mode === "custom" && choice.customFormat.trim()) {
      return {
        format: choice.customFormat.trim(),
        extraArgs: [],
        outputTemplate: "%(title)s [%(id)s].%(ext)s",
        presetId: null,
      };
    }
    if (choice.quality === "audio" || choice.type === "mp3" || choice.type === "m4a") {
      return {
        format: "bestaudio/best",
        extraArgs:
          choice.type === "mp3" || choice.type === "m4a"
            ? ["-x", "--audio-format", choice.type]
            : [],
        outputTemplate: "%(title)s [%(id)s].%(ext)s",
        presetId: null,
      };
    }
    const height = choice.quality === "best" ? null : Number(choice.quality);
    const cap = height ? `[height<=${height}]` : "";
    const bestWithCap = height ? `best${cap}/best` : "best";
    if (choice.type === "mp4") {
      return {
        format: `bv*${cap}[ext=mp4]+ba[ext=m4a]/b${cap}[ext=mp4]/${bestWithCap}`,
        extraArgs: ["--merge-output-format", "mp4"],
        outputTemplate: "%(title)s [%(id)s].%(ext)s",
        presetId: null,
      };
    }
    if (choice.type === "webm") {
      return {
        format: `bv*${cap}[ext=webm]+ba[ext=webm]/b${cap}[ext=webm]/${bestWithCap}`,
        extraArgs: ["--merge-output-format", "webm"],
        outputTemplate: "%(title)s [%(id)s].%(ext)s",
        presetId: null,
      };
    }
    return {
      format: height ? `bestvideo${cap}+bestaudio/best${cap}/best` : "bestvideo+bestaudio/best",
      extraArgs: [],
      outputTemplate: "%(title)s [%(id)s].%(ext)s",
      presetId: null,
    };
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

  function enqueuePresetTargets(p: Preset) {
    if (!probeData) return [];
    if (probeData.kind === "playlist") {
      return probeData.entries.flatMap((e, index) =>
        choiceAt(index).selected
          ? [
              {
                url: e.url,
                title: e.title,
                range: null as string | null,
                format: p.format,
                outputTemplate: p.outputTemplate,
                outputDir: p.outputDir ?? $settings.outputDir,
                presetId: p.id,
                extraArgs: presetExtraArgs(p),
              },
            ]
          : [],
      );
    }
    return [
      {
        url: preferredDownloadUrl(),
        title: probeData.title,
        range: null,
        format: probe.backend === "ytdlp" ? p.format : null,
        outputTemplate: p.outputTemplate,
        outputDir: p.outputDir ?? $settings.outputDir,
        presetId: p.id,
        extraArgs: presetExtraArgs(p),
      },
    ];
  }

  function enqueuePlaylistTargets() {
    if (probeData?.kind !== "playlist") return [];
    return probeData.entries.flatMap((e, index) => {
      const choice = choiceAt(index);
      if (!choice.selected) return [];
      const resolved = formatFromPlaylistRule(choice);
      return [
        {
          url: e.url,
          title: e.title,
          range: null as string | null,
          format: resolved.format,
          outputTemplate: resolved.outputTemplate,
          outputDir: $settings.outputDir,
          presetId: resolved.presetId,
          extraArgs: resolved.extraArgs,
        },
      ];
    });
  }

  function enqueueLegacyTargets() {
    if (!probeData) return [];
    if (probeData.kind === "playlist") {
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
    for (const t of enqueuePresetTargets(p)) {
      const spec: JobSpec = {
        url: t.url,
        format: t.format,
        outputTemplate: t.outputTemplate,
        outputDir: t.outputDir,
        presetId: t.presetId,
        extraArgs: t.extraArgs,
        title: t.title,
        playlistItems: t.range,
      };
      await enqueueJob(spec);
    }
  }

  async function enqueueSelectedPlaylist() {
    for (const t of enqueuePlaylistTargets()) {
      const spec: JobSpec = {
        url: t.url,
        format: t.format,
        outputTemplate: t.outputTemplate,
        outputDir: t.outputDir,
        presetId: t.presetId,
        extraArgs: t.extraArgs,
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
    for (const t of enqueueLegacyTargets()) {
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
    <section class="playlist-manager">
      <div class="playlist-toolbar">
        <div>
          <h3>Playlist items</h3>
          <p>{selectedPlaylistCount} of {probeData.entries.length} selected</p>
        </div>
        <div class="playlist-actions">
          <button type="button" class="mini" onclick={() => setAllPlaylistSelected(true)}>
            Select all
          </button>
          <button type="button" class="mini" onclick={() => setAllPlaylistSelected(false)}>
            Clear
          </button>
        </div>
      </div>

      <div class="bulk-tools">
        <div class="bulk-group">
          <label>
            Quality
            <select
              value={bulkQuality}
              disabled={isAudioPlaylistType(bulkType)}
              onchange={(event) =>
                setBulkQuality(event.currentTarget.value as PlaylistQuality)}
            >
              {#each qualityOptionsForType(bulkType) as option}
                <option value={option.value}>{option.label}</option>
              {/each}
            </select>
          </label>
          <label>
            Type
            <select
              value={bulkType}
              onchange={(event) => setBulkType(event.currentTarget.value as PlaylistType)}
            >
              {#each PLAYLIST_TYPES as option}
                <option value={option.value}>{option.label}</option>
              {/each}
            </select>
          </label>
          <button type="button" class="mini solid" onclick={applyBulkPlaylistRule}>
            Apply to selected
          </button>
        </div>
        <div class="bulk-group">
          <label>
            Preset
            <select bind:value={bulkPresetId}>
              <option value="">Choose preset</option>
              {#each $presets as p}
                <option value={p.id}>{p.name}</option>
              {/each}
            </select>
          </label>
          <button
            type="button"
            class="mini solid"
            onclick={applyBulkPlaylistPreset}
            disabled={!bulkPresetId}
          >
            Apply preset
          </button>
        </div>
      </div>

      <div class="playlist-list" aria-label="Playlist items">
        {#each probeData.entries as entry, index (entry.url + index)}
          {@const choice = choiceAt(index)}
          <article class="playlist-item" class:disabled={!choice.selected}>
            <label class="playlist-check">
              <input
                type="checkbox"
                checked={choice.selected}
                onchange={(event) =>
                  updatePlaylistChoice(index, { selected: event.currentTarget.checked })}
              />
              <span>{index + 1}</span>
            </label>
            {#if entry.thumbnail}
              <img class="playlist-thumb" src={entry.thumbnail} alt="" />
            {/if}
            <div class="playlist-main">
              <div class="playlist-title" dir="auto">
                {entry.title ?? summarizeUrl(entry.url)}
              </div>
              <div class="playlist-meta">
                {#if entry.duration != null}
                  <span>{formatDuration(entry.duration)}</span>
                {/if}
                {#if entry.uploader}
                  <span>{entry.uploader}</span>
                {/if}
              </div>
              <div class="playlist-controls">
                <select
                  value={choice.mode}
                  onchange={(event) =>
                    updatePlaylistChoice(index, {
                      mode: event.currentTarget.value as PlaylistMode,
                    })}
                >
                  <option value="rule">Quality/type</option>
                  <option value="preset">Preset</option>
                  <option value="custom">Custom format</option>
                </select>

                {#if choice.mode === "rule"}
                  <select
                    value={choice.quality}
                    disabled={isAudioPlaylistType(choice.type)}
                    onchange={(event) =>
                      updatePlaylistChoice(index, {
                        quality: event.currentTarget.value as PlaylistQuality,
                      })}
                  >
                    {#each qualityOptionsForType(choice.type) as option}
                      <option value={option.value}>{option.label}</option>
                    {/each}
                  </select>
                  <select
                    value={choice.type}
                    onchange={(event) =>
                      updatePlaylistChoice(index, {
                        type: event.currentTarget.value as PlaylistType,
                      })}
                  >
                    {#each PLAYLIST_TYPES as option}
                      <option value={option.value}>{option.label}</option>
                    {/each}
                  </select>
                {:else if choice.mode === "preset"}
                  <select
                    value={choice.presetId}
                    onchange={(event) =>
                      updatePlaylistChoice(index, { presetId: event.currentTarget.value })}
                  >
                    <option value="">Default preset</option>
                    {#each $presets as p}
                      <option value={p.id}>{p.name}</option>
                    {/each}
                  </select>
                {:else}
                  <input
                    class="custom-format"
                    value={choice.customFormat}
                    placeholder="yt-dlp format, e.g. bv*[height<=720]+ba/b"
                    oninput={(event) =>
                      updatePlaylistChoice(index, {
                        customFormat: event.currentTarget.value,
                      })}
                  />
                {/if}
              </div>
            </div>
          </article>
        {/each}
      </div>

      <div class="playlist-footer">
        <span>{selectedPlaylistCount} selected</span>
        <button
          class="primary playlist-download"
          onclick={enqueueSelectedPlaylist}
          disabled={selectedPlaylistCount === 0}
        >
          Queue selected videos
        </button>
      </div>
    </section>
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
  .playlist-manager {
    margin-top: 1rem;
    border-top: 1px solid var(--border);
    padding-top: 1rem;
  }
  .playlist-toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    flex-wrap: wrap;
  }
  .playlist-toolbar h3 {
    margin: 0;
  }
  .playlist-toolbar p {
    margin: 0.2rem 0 0;
    color: var(--muted);
    font-size: 0.82rem;
  }
  .playlist-actions,
  .bulk-tools,
  .bulk-group,
  .playlist-controls {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    flex-wrap: wrap;
  }
  .bulk-tools {
    margin-top: 0.75rem;
    padding: 0.75rem;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: color-mix(in srgb, var(--input-bg) 72%, transparent);
    justify-content: space-between;
    align-items: flex-end;
    gap: 0.75rem 1rem;
  }
  .bulk-group {
    align-items: flex-end;
  }
  .bulk-group label {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 92px;
    color: var(--muted);
    font-size: 0.72rem;
    font-weight: 650;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .playlist-manager select,
  .custom-format {
    min-height: 34px;
    padding: 0.35rem 0.55rem;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: inherit;
  }
  .mini {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 34px;
    padding: 0.35rem 0.7rem;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--muted);
    cursor: pointer;
    font-size: 0.8rem;
    font-weight: 650;
  }
  .mini:hover {
    color: var(--accent);
    border-color: var(--accent);
  }
  .mini.solid {
    background: color-mix(in srgb, var(--accent) 12%, var(--input-bg));
    color: var(--accent);
    border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
  }
  .mini:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .playlist-list {
    margin-top: 0.75rem;
    max-height: min(46vh, 520px);
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--input-bg);
    scrollbar-gutter: stable;
  }
  .playlist-item {
    display: grid;
    grid-template-columns: 48px minmax(0, 1fr);
    grid-template-areas:
      "check main"
      "thumb main";
    gap: 0.5rem 0.75rem;
    padding: 0.65rem 0.75rem;
    border-bottom: 1px solid var(--border);
  }
  .playlist-item:has(.playlist-thumb) {
    grid-template-columns: 48px 84px minmax(0, 1fr);
    grid-template-areas: "check thumb main";
  }
  .playlist-item:last-child {
    border-bottom: none;
  }
  .playlist-item.disabled {
    opacity: 0.55;
  }
  .playlist-check {
    grid-area: check;
    display: flex;
    align-items: center;
    gap: 0.45rem;
    color: var(--muted);
    font-size: 0.78rem;
    font-variant-numeric: tabular-nums;
    min-height: 34px;
  }
  .playlist-thumb {
    grid-area: thumb;
    width: 84px;
    height: 48px;
    object-fit: cover;
    border-radius: 6px;
    border: 1px solid var(--border);
  }
  .playlist-main {
    grid-area: main;
    min-width: 0;
  }
  .playlist-title {
    font-weight: 650;
    line-height: 1.35;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .playlist-meta {
    margin-top: 0.2rem;
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    color: var(--muted);
    font-size: 0.78rem;
  }
  .playlist-controls {
    margin-top: 0.5rem;
    display: grid;
    grid-template-columns: minmax(135px, 1.2fr) minmax(88px, 0.7fr) minmax(88px, 0.7fr);
    align-items: center;
    gap: 0.45rem;
    max-width: 540px;
  }
  .playlist-controls select,
  .playlist-controls .custom-format {
    width: 100%;
    min-width: 0;
  }
  .custom-format {
    grid-column: span 2;
  }
  .playlist-footer {
    position: sticky;
    bottom: 0;
    z-index: 2;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.75rem;
    margin-top: 0.75rem;
    padding: 0.65rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: color-mix(in srgb, var(--panel) 94%, transparent);
    box-shadow: 0 -10px 24px color-mix(in srgb, #000 12%, transparent);
  }
  .playlist-footer span {
    color: var(--muted);
    font-size: 0.84rem;
    font-weight: 650;
  }
  .playlist-download {
    margin-top: 0;
    align-self: center;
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
    .playlist-item {
      grid-template-columns: 42px minmax(0, 1fr);
      grid-template-areas: "check main";
    }
    .playlist-thumb {
      display: none;
    }
    .bulk-tools,
    .bulk-group {
      align-items: stretch;
    }
    .bulk-group label,
    .bulk-group button,
    .playlist-footer button {
      flex: 1 1 140px;
    }
    .playlist-controls {
      grid-template-columns: 1fr 1fr;
      max-width: none;
    }
    .playlist-controls select:first-child,
    .playlist-controls .custom-format {
      grid-column: 1 / -1;
    }
    .playlist-controls select,
    .custom-format {
      min-width: 0;
    }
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
