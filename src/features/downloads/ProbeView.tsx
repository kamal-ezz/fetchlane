import { useMemo, useRef, useState } from "react";
import type { ExtractionResult, ProbeFormat, JobSpec } from "@/lib/types";
import { errorMessage, folderLabel, formatBytes, formatDuration, hostLabel } from "@/lib/format";
import { enqueueJob, presets, setDefaultOutputDir, settings, useStore } from "@/lib/stores";
import { api } from "@/lib/api";
import { presetExtraArgs } from "@/lib/preset-args";
import DestinationPicker from "@/features/downloads/DestinationPicker";
import { cn } from "@/lib/cn";
import { SimpleSelect } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { bestSize, dimensions, displaySourceLabel, hasAudio, hasVideo, isCompatible, preferFormat, qualityLabel, resolutionHeight as resHeight, summarizeUrl, typeLabel, vcodecShort, acodecShort } from "@/features/downloads/probe-format";
function capabilityDotColor(kind: string): string {
  if (kind === "supported") {
    return "bg-ok shadow-[0_0_0_3px_color-mix(in_srgb,var(--ok)_14%,transparent)]";
  }
  if (kind === "fallback") {
    return "bg-warn shadow-[0_0_0_3px_color-mix(in_srgb,var(--warn)_14%,transparent)]";
  }
  if (["unsupported", "blocked", "drm", "auth"].includes(kind)) {
    return "bg-danger shadow-[0_0_0_3px_color-mix(in_srgb,var(--danger)_14%,transparent)]";
  }
  return "bg-muted shadow-[0_0_0_3px_color-mix(in_srgb,var(--muted)_12%,transparent)]";
}
interface Props {
  probe: ExtractionResult;
  onClear: () => void;
}
type FormatFilter = "all" | "mp4" | "webm" | "audio";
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
  outputDir: string;
}
const PLAYLIST_QUALITIES: {
  value: PlaylistQuality;
  label: string;
}[] = [{
  value: "best",
  label: "Best"
}, {
  value: "2160",
  label: "4K"
}, {
  value: "1440",
  label: "1440p"
}, {
  value: "1080",
  label: "1080p"
}, {
  value: "720",
  label: "720p"
}, {
  value: "480",
  label: "480p"
}, {
  value: "360",
  label: "360p"
}, {
  value: "audio",
  label: "Audio"
}];
const VIDEO_PLAYLIST_QUALITIES = PLAYLIST_QUALITIES.filter(option => option.value !== "audio");
const AUDIO_PLAYLIST_QUALITIES = PLAYLIST_QUALITIES.filter(option => option.value === "audio");
const PLAYLIST_TYPES: {
  value: PlaylistType;
  label: string;
}[] = [{
  value: "mp4",
  label: "MP4"
}, {
  value: "webm",
  label: "WEBM"
}, {
  value: "source",
  label: "Source"
}, {
  value: "mp3",
  label: "MP3"
}, {
  value: "m4a",
  label: "M4A"
}];
const FORMAT_FILTERS: {
  key: FormatFilter;
  label: string;
}[] = [{
  key: "all",
  label: "All"
}, {
  key: "mp4",
  label: "MP4"
}, {
  key: "webm",
  label: "WEBM"
}, {
  key: "audio",
  label: "Audio"
}];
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
    outputDir: ""
  };
}
function isAudioPlaylistType(type: PlaylistType): boolean {
  return type === "mp3" || type === "m4a";
}
function qualityOptionsForType(type: PlaylistType) {
  return isAudioPlaylistType(type) ? AUDIO_PLAYLIST_QUALITIES : VIDEO_PLAYLIST_QUALITIES;
}
function normalizePlaylistRule(choice: PlaylistChoice): PlaylistChoice {
  if (isAudioPlaylistType(choice.type)) {
    return {
      ...choice,
      quality: "audio"
    };
  }
  if (choice.quality === "audio") {
    return {
      ...choice,
      quality: "1080"
    };
  }
  return choice;
}
export default function ProbeView({
  probe,
  onClear
}: Props) {
  const $presets = useStore(presets);
  const $settings = useStore(settings);
  const probeData = probe.probe;
  const [selectedFormat, setSelectedFormat] = useState<string>("");
  const [outputDirOverride, setOutputDirOverride] = useState("");
  const [playlistChoices, setPlaylistChoices] = useState<Record<string, PlaylistChoice>>({});
  const [playlistStateKey, setPlaylistStateKey] = useState("");
  const [bulkQuality, setBulkQuality] = useState<PlaylistQuality>("1080");
  const [bulkType, setBulkTypeState] = useState<PlaylistType>("mp4");
  const [bulkPresetId, setBulkPresetId] = useState("");
  const [playlistSubfolder, setPlaylistSubfolder] = useState(false);
  const [playlistFolderName, setPlaylistFolderName] = useState("Playlist");
  const [playlistFileTemplate, setPlaylistFileTemplate] = useState("{index} - %(title)s [%(id)s].%(ext)s");
  const [sortCol, setSortCol] = useState<"default" | "resolution" | "size">("default");
  const [sortAsc, setSortAsc] = useState(false);
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("all");
  const [showTechnical, setShowTechnical] = useState(false);
  const [enqueueError, setEnqueueError] = useState<string | null>(null);
  const [queueing, setQueueing] = useState(false);
  const queueingRef = useRef(false);
  const currentPlaylistKey = probeData?.kind === "playlist" ? `${probeData.originalUrl}|${probeData.entries.length}` : "";
  if (currentPlaylistKey !== playlistStateKey) {
    const next: Record<string, PlaylistChoice> = {};
    if (probeData?.kind === "playlist") {
      probeData.entries.forEach((_, index) => {
        next[playlistKey(index)] = defaultPlaylistChoice();
      });
    }
    setPlaylistStateKey(currentPlaylistKey);
    setPlaylistChoices(next);
    setPlaylistFolderName(probeData?.kind === "playlist" && probeData.title?.trim() ? probeData.title.trim() : "Playlist");
    setPlaylistFileTemplate("{index} - %(title)s [%(id)s].%(ext)s");
  }
  const outputDir = outputDirOverride || $settings.outputDir;
  const isCustomOutputDir = Boolean(outputDirOverride && outputDirOverride !== $settings.outputDir);
  const isNativeExtraction = probe.backend === "ytdlp";
  const hasResolvedSources = probe.sources.length > 0;
  const canDownload = !!probeData && (isNativeExtraction || hasResolvedSources);
  const technicalWarnings = useMemo(() => Array.from(new Set(probe.warnings.filter(warning => warning.trim()))), [probe.warnings]);
  const displayTitle = useMemo(() => {
    if (probeData?.title?.trim()) return probeData.title.trim();
    return summarizeUrl(probe.requestedUrl);
  }, [probeData, probe.requestedUrl]);
  const displaySubline = probeData?.uploader ? probeData.uploader : hostLabel(probe.requestedUrl);
  function backendLabel(): string {
    if (probe.backend === "browser") return "browser assist";
    if (probe.backend === "ajax") return "player handoff";
    if (probe.backend === "generic") return "page source";
    return "yt-dlp";
  }
  function capabilityTitle(): string {
    if (canDownload) return "Ready to download";
    if (probe.capability.kind === "drm") return "DRM-protected media";
    if (probe.capability.kind === "auth") return "Authentication required";
    if (probe.capability.kind === "blocked") return "Access blocked";
    if (probe.capability.kind === "unsupported") return "Media unavailable";
    return "Download needs attention";
  }
  const resolvedSourceSummary = useMemo(() => {
    if (!probe.sources.length) return null;
    const kinds = new Set(probe.sources.map(source => source.kind));
    if (kinds.has("hls")) {
      return probe.sources.length > 1 ? "Adaptive HLS stream detected with multiple variants." : "Adaptive HLS stream detected.";
    }
    if (kinds.has("dash")) {
      return "Adaptive DASH stream detected.";
    }
    return probe.sources.length > 1 ? `Found ${probe.sources.length} direct stream options.` : "Found a direct video stream.";
  }, [probe.sources]);
  const sourceChips = useMemo(() => {
    if (probe.backend === "ytdlp") return [];
    const chips: string[] = [];
    const kinds = new Set(probe.sources.map(source => source.kind));
    if (kinds.has("hls")) chips.push("HLS");else if (kinds.has("dash")) chips.push("DASH");else if (probe.sources.length) chips.push("Direct");
    if (probe.sources.length > 1) {
      chips.push(`${probe.sources.length} variants`);
    }
    chips.push(probe.backend === "browser" ? "Browser-assisted" : backendLabel());
    return chips;
  }, [probe.sources, probe.backend]);
  function choiceAt(index: number, choices: Record<string, PlaylistChoice> = playlistChoices): PlaylistChoice {
    return normalizePlaylistRule(choices[playlistKey(index)] ?? defaultPlaylistChoice());
  }
  function updatePlaylistChoice(index: number, patch: Partial<PlaylistChoice>) {
    const key = playlistKey(index);
    setPlaylistChoices(prev => ({
      ...prev,
      [key]: normalizePlaylistRule({
        ...choiceAt(index, prev),
        ...patch
      })
    }));
  }
  function setBulkType(type: PlaylistType) {
    setBulkTypeState(type);
    if (isAudioPlaylistType(type)) setBulkQuality("audio");else setBulkQuality(prev => prev === "audio" ? "1080" : prev);
  }
  function handleBulkQuality(quality: PlaylistQuality) {
    setBulkQuality(isAudioPlaylistType(bulkType) ? "audio" : quality);
  }
  const selectedPlaylistCount = useMemo(() => {
    if (probeData?.kind !== "playlist") return 0;
    return probeData.entries.filter((_, index) => choiceAt(index).selected).length;
  }, [probeData, playlistChoices]);
  function setAllPlaylistSelected(selected: boolean) {
    if (probeData?.kind !== "playlist") return;
    setPlaylistChoices(prev => {
      const next = {
        ...prev
      };
      probeData.entries.forEach((_, index) => {
        const key = playlistKey(index);
        next[key] = {
          ...choiceAt(index, prev),
          selected
        };
      });
      return next;
    });
  }
  function applyBulkPlaylistRule() {
    if (probeData?.kind !== "playlist") return;
    setPlaylistChoices(prev => {
      const next = {
        ...prev
      };
      probeData.entries.forEach((_, index) => {
        const current = choiceAt(index, prev);
        if (!current.selected) return;
        next[playlistKey(index)] = {
          ...current,
          mode: "rule",
          quality: isAudioPlaylistType(bulkType) ? "audio" : bulkQuality,
          type: bulkType
        };
      });
      return next;
    });
  }
  function applyBulkPlaylistPreset() {
    if (probeData?.kind !== "playlist" || !bulkPresetId) return;
    setPlaylistChoices(prev => {
      const next = {
        ...prev
      };
      probeData.entries.forEach((_, index) => {
        const current = choiceAt(index, prev);
        if (!current.selected) return;
        next[playlistKey(index)] = {
          ...current,
          mode: "preset",
          presetId: bulkPresetId
        };
      });
      return next;
    });
  }
  function sanitizePathSegment(value: string, fallback: string): string {
    return value.replace(/[\\/:*?"<>|]+/g, "-").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\.+$/g, "").trim().slice(0, 120) || fallback;
  }
  function playlistOutputTemplate(fallbackTemplate: string | null, index: number): string | null {
    if (probeData?.kind !== "playlist") return fallbackTemplate;
    const width = Math.max(2, String(probeData.entries.length).length);
    const indexText = String(index + 1).padStart(width, "0");
    const requestedTemplate = playlistFileTemplate.trim() || fallbackTemplate;
    const fileTemplate = (requestedTemplate ?? "%(title)s [%(id)s].%(ext)s").replaceAll("{index}", indexText);
    if (!playlistSubfolder) return fileTemplate;
    if (/^(?:[a-zA-Z]:[\\/]|[\\/]{1,2})/.test(fileTemplate)) {
      return fileTemplate;
    }
    const folder = sanitizePathSegment(playlistFolderName, "Playlist");
    return `${folder}/${fileTemplate}`;
  }
  function formatFromPlaylistRule(choice: PlaylistChoice): {
    format: string;
    extraArgs: string[];
    outputTemplate: string | null;
    presetId: string | null;
  } {
    if (choice.mode === "preset") {
      const preset = $presets.find(p => p.id === choice.presetId) ?? $presets[0];
      return {
        format: preset?.format ?? "best",
        extraArgs: preset ? presetExtraArgs(preset) : [],
        outputTemplate: preset?.outputTemplate ?? "%(title)s [%(id)s].%(ext)s",
        presetId: preset?.id ?? null
      };
    }
    if (choice.mode === "custom" && choice.customFormat.trim()) {
      return {
        format: choice.customFormat.trim(),
        extraArgs: [],
        outputTemplate: "%(title)s [%(id)s].%(ext)s",
        presetId: null
      };
    }
    if (choice.quality === "audio" || choice.type === "mp3" || choice.type === "m4a") {
      return {
        format: "bestaudio/best",
        extraArgs: choice.type === "mp3" || choice.type === "m4a" ? ["-x", "--audio-format", choice.type] : [],
        outputTemplate: "%(title)s [%(id)s].%(ext)s",
        presetId: null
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
        presetId: null
      };
    }
    if (choice.type === "webm") {
      return {
        format: `bv*${cap}[ext=webm]+ba[ext=webm]/b${cap}[ext=webm]/${bestWithCap}`,
        extraArgs: ["--merge-output-format", "webm"],
        outputTemplate: "%(title)s [%(id)s].%(ext)s",
        presetId: null
      };
    }
    return {
      format: height ? `bestvideo${cap}+bestaudio/best${cap}/best` : "bestvideo+bestaudio/best",
      extraArgs: [],
      outputTemplate: "%(title)s [%(id)s].%(ext)s",
      presetId: null
    };
  }
  const visibleFormats = useMemo(() => {
    const all = probeData?.formats ?? [];
    const eligible = all.filter(f => {
      if (f.ext === "mhtml") return false;
      return isNativeExtraction && all.length > 1 ? hasVideo(f) || hasAudio(f) : true;
    });
    if (!isNativeExtraction) return eligible;
    const byKey = new Map<string, ProbeFormat>();
    for (const f of eligible) {
      const key = hasVideo(f) ? `v|${resHeight(f.resolution)}|${f.ext}|${vcodecShort(f)}|${f.fps ?? ""}` : `a|${f.ext}|${acodecShort(f)}`;
      const current = byKey.get(key);
      if (!current || preferFormat(f, current)) byKey.set(key, f);
    }
    return [...byKey.values()];
  }, [probeData, isNativeExtraction]);
  const recommendedId = useMemo(() => {
    const video = visibleFormats.filter(hasVideo);
    if (!video.length) return visibleFormats[0]?.formatId ?? null;
    const byHeightDesc = (a: ProbeFormat, b: ProbeFormat) => resHeight(b.resolution) - resHeight(a.resolution);
    const compat1080 = video.filter(f => isCompatible(f) && resHeight(f.resolution) <= 1080).sort(byHeightDesc);
    if (compat1080.length) return compat1080[0].formatId;
    const mp4 = video.filter(f => f.ext === "mp4").sort(byHeightDesc);
    if (mp4.length) return mp4[0].formatId;
    return [...video].sort(byHeightDesc)[0].formatId;
  }, [visibleFormats]);
  function toggleSort(col: "resolution" | "size") {
    if (sortCol === col) setSortAsc(prev => !prev);else {
      setSortCol(col);
      setSortAsc(false);
    }
  }
  const sortedFormats = useMemo(() => {
    function passesFilter(f: ProbeFormat): boolean {
      if (formatFilter === "all") return true;
      if (formatFilter === "audio") return !hasVideo(f) && hasAudio(f);
      return f.ext === formatFilter;
    }
    const arr = visibleFormats.filter(passesFilter);
    if (sortCol === "default") {
      arr.sort((a, b) => {
        if (recommendedId) {
          if (a.formatId === recommendedId) return -1;
          if (b.formatId === recommendedId) return 1;
        }
        const score = (f: ProbeFormat) => hasVideo(f) && hasAudio(f) ? 0 : hasVideo(f) ? 1 : 2;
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
  }, [visibleFormats, formatFilter, sortCol, sortAsc, recommendedId]);
  const activeFormat = useMemo(() => {
    const ids = new Set(sortedFormats.map(f => f.formatId));
    if (selectedFormat && ids.has(selectedFormat)) return selectedFormat;
    if (recommendedId && ids.has(recommendedId)) return recommendedId;
    return "";
  }, [sortedFormats, selectedFormat, recommendedId]);
  function resolvedUrlForFormat(formatId: string): string | null {
    return probe.sources.find(source => source.formatId === formatId)?.url ?? null;
  }
  function preferredDownloadUrl(): string {
    const fallbackUrl = probeData?.originalUrl ?? probe.requestedUrl;
    return probe.backend === "ytdlp" ? fallbackUrl : probe.sources[0]?.url ?? fallbackUrl;
  }
  function enqueuePlaylistTargets() {
    if (probeData?.kind !== "playlist") return [];
    return probeData.entries.flatMap((e, index) => {
      const choice = choiceAt(index);
      if (!choice.selected) return [];
      const resolved = formatFromPlaylistRule(choice);
      return [{
        url: e.url,
        title: e.title,
        range: null as string | null,
        format: resolved.format,
        outputTemplate: playlistOutputTemplate(resolved.outputTemplate, index),
        outputDir: choice.outputDir || outputDir,
        presetId: resolved.presetId,
        extraArgs: resolved.extraArgs,
        collection: {
          sourceUrl: probeData.originalUrl,
          title: probeData.title,
          index: index + 1,
          total: probeData.entries.length
        }
      }];
    });
  }
  function enqueueLegacyTargets() {
    if (!probeData) return [];
    if (probeData.kind === "playlist") {
      return probeData.entries.map((e, index) => ({
        url: e.url,
        title: e.title,
        range: null as string | null,
        collection: {
          sourceUrl: probeData.originalUrl,
          title: probeData.title,
          index: index + 1,
          total: probeData.entries.length
        }
      }));
    }
    return [{
      url: preferredDownloadUrl(),
      title: probeData.title,
      range: null,
      collection: null
    }];
  }
  async function runQueueAction(action: () => Promise<void>) {
    if (queueingRef.current) return;
    queueingRef.current = true;
    setQueueing(true);
    setEnqueueError(null);
    try {
      await action();
    } catch (error) {
      setEnqueueError(errorMessage(error));
    } finally {
      queueingRef.current = false;
      setQueueing(false);
    }
  }
  async function enqueueSelectedPlaylist() {
    await runQueueAction(async () => {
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
          collection: t.collection
        };
        await enqueueJob(spec);
      }
    });
  }
  async function enqueueDefaultFormat() {
    if (!probeData) return;
    await runQueueAction(async () => {
      const spec: JobSpec = {
        url: preferredDownloadUrl(),
        format: null,
        outputTemplate: "%(title)s [%(id)s].%(ext)s",
        outputDir,
        presetId: null,
        extraArgs: [],
        title: probeData.title,
        playlistItems: null,
        collection: null
      };
      await enqueueJob(spec);
    });
  }
  async function enqueueWithFormat() {
    if (!activeFormat || !probeData) return;
    await runQueueAction(async () => {
      const selected = visibleFormats.find(format => format.formatId === activeFormat);
      const selectedUrl = probe.backend === "ytdlp" ? preferredDownloadUrl() : resolvedUrlForFormat(activeFormat) ?? preferredDownloadUrl();
      const requiredBytes = bestSize(selected ?? {
        filesize: null,
        filesizeApprox: null
      });
      const needsAudio = selected && hasVideo(selected) && !hasAudio(selected);
      const formatString = needsAudio ? `${activeFormat}+bestaudio/${activeFormat}` : activeFormat;
      for (const t of enqueueLegacyTargets()) {
        const spec: JobSpec = {
          url: probeData.kind === "playlist" ? t.url : selectedUrl,
          format: probe.backend === "ytdlp" ? formatString : null,
          outputTemplate: "%(title)s [%(id)s].%(ext)s",
          outputDir,
          presetId: null,
          extraArgs: [],
          title: t.title,
          playlistItems: t.range,
          collection: t.collection
        };
        await enqueueJob(spec, requiredBytes);
      }
    });
  }
  async function setCurrentOutputDirAsDefault() {
    setEnqueueError(null);
    try {
      await setDefaultOutputDir(outputDir);
    } catch (error) {
      setEnqueueError(errorMessage(error));
    }
  }
  async function openCurrentOutputDir() {
    setEnqueueError(null);
    try {
      await api.openPath(outputDir);
    } catch (error) {
      setEnqueueError(errorMessage(error));
    }
  }
  return <div className={"mt-[1.35rem]"}>
      <header className={"flex min-w-0 items-center gap-[0.9rem] max-[720px]:items-start"}>
        {probeData?.thumbnail && <img className={"h-12 w-[84px] shrink-0 rounded-md border border-border object-cover"} src={probeData.thumbnail} alt="" />}
        <div className={"min-w-0 flex-1"}>
          <h2 className={"mt-0 mb-[0.3rem] line-clamp-2 text-[1.25rem] leading-[1.4] tracking-normal"} dir="auto">{displayTitle}</h2>
          <p className="m-0 flex flex-wrap items-center gap-[0.45rem] text-[0.9rem] text-muted">
            {displaySubline ? <bdi>{displaySubline}</bdi> : null}
            {probeData?.kind === "playlist" ? <>
                <span>Playlist</span>
                <span>{probeData.entries.length} items</span>
              </> : probeData?.duration != null ? <span>{formatDuration(probeData.duration)}</span> : <span>{probe.capability.kind}</span>}
          </p>
          {sourceChips.length > 0 && <div className={"mt-[0.65rem] flex flex-wrap gap-[0.4rem]"} aria-label="Detected stream summary">
              {sourceChips.map(chip => <span key={chip} className={"rounded-full bg-hover/75 px-[0.55rem] py-[0.18rem] text-[0.74rem] font-[650] text-muted"}>{chip}</span>)}
            </div>}
        </div>
        <button className={"cursor-pointer rounded-lg border border-border bg-transparent px-[0.8rem] py-[0.4rem] text-muted"} onClick={onClear}>
          Cancel
        </button>
      </header>

      {(!canDownload || technicalWarnings.length > 0 || hasResolvedSources) && <section className={"mt-4"} aria-label="Probe result">
          {!canDownload && <div className="flex items-center gap-[0.8rem] border-b border-border py-[0.95rem] max-[720px]:flex-wrap max-[720px]:items-start">
              <span className={cn("size-[0.62rem] shrink-0 rounded-full", capabilityDotColor(probe.capability.kind))} aria-hidden="true">
          </span>
              <div className="min-w-0 flex-1">
                <strong className="mb-[0.2rem] block">{capabilityTitle()}</strong>
                <p className="m-0 text-[0.84rem] text-muted">
                  {probe.capability.reason ?? "Fetchlane finished checking this URL."}
                </p>
              </div>
            </div>}

          {(technicalWarnings.length > 0 || hasResolvedSources) && <details className="pt-3" open={showTechnical} onToggle={event => setShowTechnical((event.currentTarget as HTMLDetailsElement).open)}>

              <summary className="cursor-pointer list-none text-[0.82rem] font-semibold text-muted hover:text-text">
                {isNativeExtraction ? "Technical details" : "How this was found"}
              </summary>
              {canDownload && resolvedSourceSummary && <p className={"mt-[0.55rem] mb-0 text-[0.82rem] text-muted"}>
                  {resolvedSourceSummary} Resolved via {backendLabel()}.
                </p>}
              {technicalWarnings.length > 0 && <ul className={"mt-[0.55rem] mb-0 list-disc pl-[1.1rem] text-[0.82rem] text-muted"}>
                  {technicalWarnings.map(warning => <li key={warning}>{warning}</li>)}
                </ul>}
              {probe.sources.length > 0 && <div className={"mt-[0.7rem] flex flex-col gap-[0.35rem]"}>
                  {probe.sources.map((source, index) => <div className={"flex flex-wrap items-start gap-[0.55rem]"} key={`${source.url}-${index}`}>
                      <span className={"rounded-full border border-border px-[0.45rem] py-[0.14rem] text-[0.68rem] font-bold tracking-[0.04em] text-muted uppercase"}>{source.kind}</span>
                      <span className={"min-w-0 flex-1 text-[0.76rem] text-muted [overflow-wrap:anywhere]"}>
                        {displaySourceLabel(source.url)}
                      </span>
                    </div>)}
                </div>}
            </details>}
        </section>}

      {canDownload && <section className={"mt-[0.85rem] flex flex-wrap items-center justify-between gap-[0.6rem] rounded-[10px] border border-border bg-panel px-3 py-[0.6rem]"} aria-label="Download location">
          <div className={"flex min-w-0 flex-1 items-center gap-[0.55rem]"}>
            <span className={"text-[0.75rem] font-[650] tracking-[0.04em] text-muted uppercase"}>Save to</span>
            <DestinationPicker value={outputDir} onChange={setOutputDirOverride} ariaLabel="Folder for this download" />

            <span className={"min-w-0 flex-1 truncate text-left text-[0.78rem] text-muted [direction:rtl]"} title={outputDir}>
              {outputDir}
            </span>
          </div>
          <div className={"flex gap-[0.4rem]"}>
            {isCustomOutputDir && <button type="button" className={"inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"} onClick={() => void setCurrentOutputDirAsDefault()}>

                Make default
              </button>}
            <button type="button" className={"inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"} disabled={!outputDir} onClick={() => void openCurrentOutputDir()}>

              Open
            </button>
          </div>
        </section>}

      {enqueueError && <p className={"mt-[0.85rem] mb-0 rounded-lg border border-edge-danger bg-danger/7 px-[0.8rem] py-[0.7rem] text-[0.82rem] text-danger"} role="alert">{enqueueError}</p>}

      {probeData?.kind === "playlist" && <section className={"mt-5"}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className={"mt-4 mb-2 text-[0.85rem] tracking-[0.05em] text-muted uppercase"}>Playlist items</h3>
              <p className="m-0 text-[0.8rem] text-muted">
                {selectedPlaylistCount} of {probeData.entries.length} selected
              </p>
            </div>
            <div className={"flex flex-wrap items-center gap-[0.45rem]"}>
              <button type="button" className={"inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"} onClick={() => setAllPlaylistSelected(true)}>

                Select all
              </button>
              <button type="button" className={"inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"} onClick={() => setAllPlaylistSelected(false)}>

                Clear
              </button>
            </div>
          </div>

          <div className={"mt-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 rounded-lg border border-border bg-input/72 p-3 max-sm:items-stretch"}>
            <div className={"flex flex-wrap items-end gap-[0.45rem] max-sm:items-stretch"}>
              <label className={"text-[0.72rem] font-[650] tracking-[0.04em] text-muted uppercase flex min-w-[92px] flex-col gap-1 max-sm:flex-[1_1_140px]"}>
                Quality
                <SimpleSelect className={"min-h-[34px] rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] text-inherit"} value={bulkQuality} disabled={isAudioPlaylistType(bulkType)} onChange={event => handleBulkQuality(event.currentTarget.value as PlaylistQuality)}>

                  {qualityOptionsForType(bulkType).map(option => <option key={option.value} value={option.value}>
                      {option.label}
                    </option>)}
                </SimpleSelect>
              </label>
              <label className={"text-[0.72rem] font-[650] tracking-[0.04em] text-muted uppercase flex min-w-[92px] flex-col gap-1 max-sm:flex-[1_1_140px]"}>
                Type
                <SimpleSelect className={"min-h-[34px] rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] text-inherit"} value={bulkType} onChange={event => setBulkType(event.currentTarget.value as PlaylistType)}>

                  {PLAYLIST_TYPES.map(option => <option key={option.value} value={option.value}>
                      {option.label}
                    </option>)}
                </SimpleSelect>
              </label>
              <button type="button" className={cn("inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50", "!border-[color-mix(in_srgb,var(--accent)_45%,var(--border))] !bg-[color-mix(in_srgb,var(--accent)_12%,var(--input-bg))] !text-accent")} onClick={applyBulkPlaylistRule}>

                Apply to selected
              </button>
            </div>
            <div className={"flex flex-wrap items-end gap-[0.45rem] max-sm:items-stretch"}>
              <label className={"text-[0.72rem] font-[650] tracking-[0.04em] text-muted uppercase flex min-w-[92px] flex-col gap-1 max-sm:flex-[1_1_140px]"}>
                Preset
                <SimpleSelect className={"min-h-[34px] rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] text-inherit"} value={bulkPresetId} onChange={event => setBulkPresetId(event.currentTarget.value)}>

                  <option value="">Choose preset</option>
                  {$presets.map(p => <option key={p.id} value={p.id}>
                      {p.name}
                    </option>)}
                </SimpleSelect>
              </label>
              <button type="button" className={cn("inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50", "!border-[color-mix(in_srgb,var(--accent)_45%,var(--border))] !bg-[color-mix(in_srgb,var(--accent)_12%,var(--input-bg))] !text-accent")} onClick={applyBulkPlaylistPreset} disabled={!bulkPresetId}>

                Apply preset
              </button>
            </div>
          </div>

          <div className={"mt-3 grid gap-[0.7rem] rounded-lg border border-border bg-input/72 p-3"}>
            <label className="flex cursor-pointer items-start gap-[0.55rem] text-muted">
              <Checkbox className="mt-[0.2rem]" checked={playlistSubfolder} onCheckedChange={setPlaylistSubfolder} />

              <span className="grid gap-[0.16rem]">
                <strong className="text-[0.82rem] text-text">Save in a playlist subfolder</strong>
                <small className="text-[0.74rem] text-muted">Keep this collection together inside the output directory.</small>
              </span>
            </label>
            <div className="grid grid-cols-2 gap-[0.65rem] max-sm:grid-cols-1">
              {playlistSubfolder && <label className="grid gap-1 text-[0.72rem] font-[650] tracking-[0.04em] text-muted uppercase">
                  Folder name
                  <input className={"min-h-[34px] rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] min-w-0 w-full normal-case tracking-normal text-text"} dir="auto" value={playlistFolderName} onChange={event => setPlaylistFolderName(event.currentTarget.value)} placeholder="Playlist title" />

                </label>}
              <label className="grid gap-1 text-[0.72rem] font-[650] tracking-[0.04em] text-muted uppercase">
                File template
                <input className={"min-h-[34px] rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] min-w-0 w-full normal-case tracking-normal text-text"} value={playlistFileTemplate} onChange={event => setPlaylistFileTemplate(event.currentTarget.value)} placeholder="{index} - %(title)s [%(id)s].%(ext)s" />

              </label>
            </div>
            <p className="m-0 min-w-0 truncate text-[0.74rem] text-muted">
              Preview: <code className="text-text">{playlistOutputTemplate(null, 0)}</code>
            </p>
          </div>

          <div className={"mt-3 max-h-[min(46vh,520px)] overflow-auto rounded-lg border border-border bg-input [scrollbar-gutter:stable]"} aria-label="Playlist items">
            {probeData.entries.map((entry, index) => {
          const choice = choiceAt(index);
          return <article className={cn("grid grid-cols-[48px_minmax(0,1fr)] gap-x-3 gap-y-2 border-b border-border px-3 py-[0.65rem] last:border-b-0 [grid-template-areas:'check_main''thumb_main'] has-[.playlist-thumb]:grid-cols-[48px_84px_minmax(0,1fr)] has-[.playlist-thumb]:[grid-template-areas:'check_thumb_main'] max-sm:!grid-cols-[42px_minmax(0,1fr)] max-sm:![grid-template-areas:'check_main']", !choice.selected && "opacity-55")} key={entry.url + index}>

                  <label className={"flex min-h-[34px] items-center gap-[0.45rem] text-[0.78rem] tabular-nums text-muted [grid-area:check]"}>
                    <Checkbox checked={choice.selected} onCheckedChange={checked => updatePlaylistChoice(index, {
                selected: checked
              })} />

                    <span>{index + 1}</span>
                  </label>
                  {entry.thumbnail && <img className={"playlist-thumb h-12 w-[84px] rounded-md border border-border object-cover [grid-area:thumb] max-sm:hidden"} src={entry.thumbnail} alt="" />}
                  <div className={"min-w-0 [grid-area:main]"}>
                    <div className={"truncate leading-[1.35] font-[650]"} dir="auto">
                      {entry.title ?? summarizeUrl(entry.url)}
                    </div>
                    <div className={"mt-[0.2rem] flex flex-wrap gap-2 text-[0.78rem] text-muted"}>
                      {entry.duration != null && <span>{formatDuration(entry.duration)}</span>}
                      {entry.uploader && <span>{entry.uploader}</span>}
                    </div>
                    <div className="mt-2 grid max-w-[540px] grid-cols-[minmax(135px,1.2fr)_minmax(88px,0.7fr)_minmax(88px,0.7fr)] items-center gap-[0.45rem] max-sm:max-w-none max-sm:grid-cols-2">
                      <SimpleSelect className="min-h-[34px] w-full min-w-0 rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] text-inherit" value={choice.mode} onChange={event => updatePlaylistChoice(index, {
                  mode: event.currentTarget.value as PlaylistMode
                })}>

                        <option value="rule">Quality/type</option>
                        <option value="preset">Preset</option>
                        <option value="custom">Custom format</option>
                      </SimpleSelect>

                      {choice.mode === "rule" ? <>
                          <SimpleSelect className="min-h-[34px] w-full min-w-0 rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] text-inherit" value={choice.quality} disabled={isAudioPlaylistType(choice.type)} onChange={event => updatePlaylistChoice(index, {
                    quality: event.currentTarget.value as PlaylistQuality
                  })}>

                            {qualityOptionsForType(choice.type).map(option => <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>)}
                          </SimpleSelect>
                          <SimpleSelect className="min-h-[34px] w-full min-w-0 rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] text-inherit" value={choice.type} onChange={event => updatePlaylistChoice(index, {
                    type: event.currentTarget.value as PlaylistType
                  })}>

                            {PLAYLIST_TYPES.map(option => <option key={option.value} value={option.value}>
                                {option.label}
                              </option>)}
                          </SimpleSelect>
                        </> : choice.mode === "preset" ? <SimpleSelect className="min-h-[34px] w-full min-w-0 rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] text-inherit" value={choice.presetId} onChange={event => updatePlaylistChoice(index, {
                  presetId: event.currentTarget.value
                })}>

                          <option value="">Default preset</option>
                          {$presets.map(p => <option key={p.id} value={p.id}>
                              {p.name}
                            </option>)}
                        </SimpleSelect> : <input className={"min-h-[34px] rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] text-inherit col-span-2 w-full min-w-0 max-sm:col-span-full"} value={choice.customFormat} placeholder="yt-dlp format, e.g. bv*[height<=720]+ba/b" onInput={event => updatePlaylistChoice(index, {
                  customFormat: event.currentTarget.value
                })} />}

                      <DestinationPicker className={"min-w-0"} value={choice.outputDir} onChange={dir => updatePlaylistChoice(index, {
                  outputDir: dir === outputDir ? "" : dir
                })} inheritLabel={`Folder: ${folderLabel(outputDir)}`} inheritDir={outputDir} ariaLabel={`Download folder for item ${index + 1}`} />

                    </div>
                  </div>
                </article>;
        })}
          </div>

          <div className="sticky bottom-0 z-2 mt-3 flex items-center justify-between gap-3 rounded-lg border border-border bg-[color-mix(in_srgb,var(--panel)_94%,transparent)] px-3 py-[0.65rem] shadow-[0_-10px_24px_color-mix(in_srgb,#000_12%,transparent)]">
            <span className="text-[0.8rem] font-[650] text-muted">{selectedPlaylistCount} selected</span>
            <button className={cn("cursor-pointer rounded-lg bg-accent px-[1.2rem] py-[0.6rem] font-semibold text-accent-contrast disabled:cursor-not-allowed disabled:opacity-50", "self-center")} onClick={enqueueSelectedPlaylist} disabled={selectedPlaylistCount === 0 || queueing}>

              {queueing ? "Checking output…" : "Queue selected videos"}
            </button>
          </div>
        </section>}

      {probeData?.kind === "video" && visibleFormats.length > 0 && canDownload && <section className="mt-4">
            <div className={"mt-2 flex flex-wrap items-center justify-between gap-3 "}>
              <h3 className={"mt-4 mb-2 text-[0.85rem] tracking-[0.05em] text-muted uppercase"}>Choose a format</h3>
              <div className={"flex flex-wrap items-center gap-[0.35rem]"} role="radiogroup" aria-label="Filter formats">

                {FORMAT_FILTERS.map(f => <button className={cn("cursor-pointer rounded-full border border-border bg-transparent px-[0.7rem] py-[0.3rem] text-[0.78rem] text-muted transition-all duration-120 motion-reduce:transition-none hover:border-accent hover:text-inherit", formatFilter === f.key && "!border-accent !bg-accent/18 !text-accent font-semibold")} key={f.key} role="radio" aria-checked={formatFilter === f.key} onClick={() => setFormatFilter(f.key)}>

                    {f.label}
                  </button>)}
              </div>
            </div>

            <div className={"mt-2 mb-3 flex max-h-[380px] flex-col overflow-y-auto rounded-[10px] border border-border bg-input [scrollbar-gutter:stable] max-sm:max-h-[60vh] max-sm:gap-2 max-sm:border-none max-sm:bg-transparent"} role="radiogroup" aria-label="Download format">

              <div className={cn("grid grid-cols-[1.25rem_5.5rem_minmax(0,1fr)_auto] items-center gap-[0.85rem] border-b border-border border-l-3 border-l-transparent px-[0.85rem] py-[0.65rem] text-[0.85rem] last:border-b-0 max-sm:grid-cols-[1.25rem_1fr_auto] max-sm:gap-x-3 max-sm:gap-y-[0.4rem] max-sm:rounded-[10px] max-sm:border max-sm:border-border max-sm:border-l-3 max-sm:bg-input max-sm:px-[0.85rem] max-sm:py-3 max-sm:[grid-template-areas:'radio_quality_size''radio_type_type']", "sticky top-0 z-1 cursor-default bg-panel py-[0.6rem] text-[0.7rem] tracking-[0.05em] text-muted uppercase max-sm:hidden")}>
                <span></span>
                <button className={cn("inline-flex cursor-pointer items-center gap-[0.3em] border-none bg-transparent p-0 text-left text-inherit [letter-spacing:inherit] [text-transform:inherit] hover:text-accent", sortCol === "resolution" && "text-accent")} onClick={() => toggleSort("resolution")}>

                  Quality
                  <span className={"text-[0.85em] opacity-70"}>
                    {sortCol === "resolution" ? sortAsc ? "↑" : "↓" : "↕"}
                  </span>
                </button>
                <span>Format</span>
                <button className={cn("inline-flex cursor-pointer items-center gap-[0.3em] border-none bg-transparent p-0 text-left text-inherit [letter-spacing:inherit] [text-transform:inherit] hover:text-accent", "justify-end text-right", sortCol === "size" && "text-accent")} onClick={() => toggleSort("size")}>

                  Size
                  <span className={"text-[0.85em] opacity-70"}>
                    {sortCol === "size" ? sortAsc ? "↑" : "↓" : "↕"}
                  </span>
                </button>
              </div>

              {!sortedFormats.length && <div className={"p-6 text-center text-[0.85rem] text-muted"}>
                  No formats match the current filter.
                </div>}

              {sortedFormats.slice(0, 30).map(f => {
          const t = typeLabel(f);
          const dim = dimensions(f);
          const isSel = activeFormat === f.formatId;
          const detail = [f.vcodec && f.vcodec !== "none" && `video ${f.vcodec}`, f.acodec && f.acodec !== "none" && `audio ${f.acodec}`, f.fps && `${f.fps} fps`, f.note].filter(Boolean).join(" · ");
          return <label className={cn("grid grid-cols-[1.25rem_5.5rem_minmax(0,1fr)_auto] items-center gap-[0.85rem] border-b border-border border-l-3 border-l-transparent px-[0.85rem] py-[0.65rem] text-[0.85rem] last:border-b-0 max-sm:grid-cols-[1.25rem_1fr_auto] max-sm:gap-x-3 max-sm:gap-y-[0.4rem] max-sm:rounded-[10px] max-sm:border max-sm:border-border max-sm:border-l-3 max-sm:bg-input max-sm:px-[0.85rem] max-sm:py-3 max-sm:[grid-template-areas:'radio_quality_size''radio_type_type']", "cursor-pointer hover:bg-hover", isSel && "!bg-accent/16 !border-l-accent")} key={f.formatId} title={detail || undefined}>

                    <input className="size-4 accent-accent" type="radio" name="fmt" value={f.formatId} checked={isSel} onChange={() => setSelectedFormat(f.formatId)} />

                    <span className={"flex flex-col leading-[1.15] max-sm:flex-row max-sm:items-baseline max-sm:gap-2 max-sm:[grid-area:quality]"}>
                      <span className={"text-base font-bold tracking-[-0.01em] max-sm:text-[1.05rem]"}>{qualityLabel(f)}</span>
                      {dim && <span className={"text-[0.7rem] tabular-nums text-muted"}>{dim}</span>}
                    </span>
                    <span className={"flex min-w-0 flex-wrap items-baseline gap-[0.35rem] max-sm:[grid-area:type]"}>
                      <span className={"text-[0.8rem] font-semibold tracking-[0.02em]"}>{t.container}</span>
                      {t.codecs && <span className={"truncate text-[0.78rem] text-muted"}>• {t.codecs}</span>}
                      {f.formatId === recommendedId && <Badge variant="outline" className="border-accent/55 bg-accent/10 px-[0.45rem] py-[0.12rem] text-[0.66rem] font-[650] tracking-[0.02em] text-accent">

                          Recommended
                        </Badge>}
                    </span>
                    <span className={"text-right text-[0.85rem] tabular-nums whitespace-nowrap text-muted max-sm:self-center max-sm:font-semibold max-sm:!text-inherit max-sm:[grid-area:size]"}>{formatBytes(bestSize(f))}</span>
                  </label>;
        })}
            </div>

            <div className={"flex items-center justify-between gap-3 max-sm:flex-col max-sm:items-stretch"}>
              <span className={"truncate text-[0.84rem] text-muted"}>
                {(() => {
            const chosen = sortedFormats.find(f => f.formatId === activeFormat);
            if (!chosen) return "Select a format to download";
            const t = typeLabel(chosen);
            const isAudio = !hasVideo(chosen) && hasAudio(chosen);
            return `${qualityLabel(chosen)} ${t.container}${!isAudio && isNativeExtraction ? " with audio" : ""}`;
          })()}
              </span>
              <button className={"cursor-pointer rounded-lg bg-accent px-[1.2rem] py-[0.6rem] font-semibold text-accent-contrast disabled:cursor-not-allowed disabled:opacity-50"} onClick={enqueueWithFormat} disabled={!activeFormat || queueing}>

                {queueing ? "Checking output…" : "Download"}
              </button>
            </div>
          </section>}

      {probeData?.kind === "video" && visibleFormats.length === 0 && canDownload && <section className="mt-4">
            <div className={"mt-2 flex flex-wrap items-center justify-between gap-3 "}>
              <h3 className={"mt-4 mb-2 text-[0.85rem] tracking-[0.05em] text-muted uppercase"}>Single stream</h3>
            </div>
            <div className={"flex items-center justify-between gap-3 max-sm:flex-col max-sm:items-stretch"}>
              <span className={"truncate text-[0.84rem] text-muted"}>
                This site offers one stream — yt-dlp picks the best available.
              </span>
              <button className={"cursor-pointer rounded-lg bg-accent px-[1.2rem] py-[0.6rem] font-semibold text-accent-contrast disabled:cursor-not-allowed disabled:opacity-50"} onClick={enqueueDefaultFormat} disabled={queueing}>

                {queueing ? "Checking output…" : "Download"}
              </button>
            </div>
          </section>}
    </div>;
}
