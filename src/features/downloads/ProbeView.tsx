import { useMemo, useRef, useState } from "react";
import type { ExtractionResult, ProbeFormat, JobSpec } from "@/lib/types";
import { errorMessage, folderLabel, formatDuration, hostLabel } from "@/lib/format";
import { enqueueJob } from "@/stores/downloads";
import { presets } from "@/stores/presets";
import { setDefaultOutputDir, settings } from "@/stores/settings";
import { useStore } from "@/stores/store";
import { api } from "@/lib/api";
import DestinationPicker from "@/features/downloads/DestinationPicker";
import { cn } from "@/lib/cn";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { audioCodecLabel, bestSize, displaySourceLabel, hasAudio, hasVideo, isCompatible, preferFormat, resolutionHeight as resHeight, summarizeUrl, videoCodecLabel } from "@/features/downloads/probe-format";
import FormatChooser, {
  type FormatFilter,
  type FormatSort,
} from "@/features/downloads/FormatChooser";
import {
  createPlaylistChoice,
  createPlaylistChoices,
  isAudioPlaylistType,
  normalizePlaylistRule,
  playlistOutputTemplate,
  PLAYLIST_TYPES,
  qualityOptionsForType,
  resolvePlaylistRule,
  type PlaylistChoice,
  type PlaylistMode,
  type PlaylistQuality,
  type PlaylistType,
} from "@/features/downloads/playlist-options";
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
function playlistKey(index: number): string {
  return String(index);
}

function PlaylistSelect<T extends string>({
  value,
  options,
  disabled,
  className,
  onValueChange,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  disabled?: boolean;
  className?: string;
  onValueChange: (value: T) => void;
}) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => onValueChange((next ?? "") as T)}
    >
      <SelectTrigger className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
export default function ProbeView({
  probe,
  onClear
}: Props) {
  const probeKey = `${probe.requestedUrl}|${probe.probe?.kind ?? "none"}|${probe.probe?.kind === "playlist" ? probe.probe.entries.length : 0}`;
  return <ProbeSession key={probeKey} probe={probe} onClear={onClear} />;
}

function ProbeSession({ probe, onClear }: Props) {
  const $presets = useStore(presets);
  const $settings = useStore(settings);
  const probeData = probe.probe;
  const [selectedFormat, setSelectedFormat] = useState<string>("");
  const [outputDirOverride, setOutputDirOverride] = useState("");
  const [playlistChoices, setPlaylistChoices] = useState<Record<string, PlaylistChoice>>(
    () => createPlaylistChoices(probeData?.kind === "playlist" ? probeData.entries.length : 0),
  );
  const [bulkQuality, setBulkQuality] = useState<PlaylistQuality>("1080");
  const [bulkType, setBulkTypeState] = useState<PlaylistType>("mp4");
  const [bulkPresetId, setBulkPresetId] = useState("");
  const [playlistSubfolder, setPlaylistSubfolder] = useState(false);
  const [playlistFolderName, setPlaylistFolderName] = useState(() =>
    probeData?.kind === "playlist" && probeData.title?.trim()
      ? probeData.title.trim()
      : "Playlist",
  );
  const [playlistFileTemplate, setPlaylistFileTemplate] = useState("{index} - %(title)s [%(id)s].%(ext)s");
  const [sortCol, setSortCol] = useState<FormatSort>("default");
  const [sortAsc, setSortAsc] = useState(false);
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("all");
  const [showTechnical, setShowTechnical] = useState(false);
  const [enqueueError, setEnqueueError] = useState<string | null>(null);
  const [queueing, setQueueing] = useState(false);
  const queueingRef = useRef(false);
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
    return normalizePlaylistRule(choices[playlistKey(index)] ?? createPlaylistChoice());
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
  const visibleFormats = useMemo(() => {
    const all = probeData?.formats ?? [];
    const eligible = all.filter(f => {
      if (f.ext === "mhtml") return false;
      return isNativeExtraction && all.length > 1 ? hasVideo(f) || hasAudio(f) : true;
    });
    if (!isNativeExtraction) return eligible;
    const byKey = new Map<string, ProbeFormat>();
    for (const f of eligible) {
      const key = hasVideo(f) ? `v|${resHeight(f.resolution)}|${f.ext}|${videoCodecLabel(f)}|${f.fps ?? ""}` : `a|${f.ext}|${audioCodecLabel(f)}`;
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
      const resolved = resolvePlaylistRule(choice, $presets);
      return [{
        url: e.url,
        title: e.title,
        range: null as string | null,
        format: resolved.format,
        outputTemplate: playlistOutputTemplate({
          fallbackTemplate: resolved.outputTemplate,
          requestedTemplate: playlistFileTemplate,
          folderName: playlistFolderName,
          useSubfolder: playlistSubfolder,
          index,
          total: probeData.entries.length,
        }),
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
  return <div className="mt-[1.35rem]">
      <header className="flex min-w-0 items-center gap-[0.9rem] max-[720px]:items-start">
        {probeData?.thumbnail && <img className="h-12 w-[84px] shrink-0 rounded-md border border-border object-cover" src={probeData.thumbnail} alt="" />}
        <div className="min-w-0 flex-1">
          <h2 className="mt-0 mb-[0.3rem] line-clamp-2 text-[1.25rem] leading-[1.4] tracking-normal" dir="auto">{displayTitle}</h2>
          <p className="m-0 flex flex-wrap items-center gap-[0.45rem] text-[0.9rem] text-muted">
            {displaySubline ? <bdi>{displaySubline}</bdi> : null}
            {probeData?.kind === "playlist" ? <>
                <span>Playlist</span>
                <span>{probeData.entries.length} items</span>
              </> : probeData?.duration != null ? <span>{formatDuration(probeData.duration)}</span> : <span>{probe.capability.kind}</span>}
          </p>
          {sourceChips.length > 0 && <div className="mt-[0.65rem] flex flex-wrap gap-[0.4rem]" aria-label="Detected stream summary">
              {sourceChips.map(chip => <span key={chip} className="rounded-full bg-hover/75 px-[0.55rem] py-[0.18rem] text-[0.74rem] font-[650] text-muted">{chip}</span>)}
            </div>}
        </div>
        <Button variant="ghost" className="cursor-pointer rounded-lg border border-border bg-transparent px-[0.8rem] py-[0.4rem] text-muted" onClick={onClear}>
          Cancel
        </Button>
      </header>

      {(!canDownload || technicalWarnings.length > 0 || hasResolvedSources) && <section className="mt-4" aria-label="Probe result">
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
              {canDownload && resolvedSourceSummary && <p className="mt-[0.55rem] mb-0 text-[0.82rem] text-muted">
                  {resolvedSourceSummary} Resolved via {backendLabel()}.
                </p>}
              {technicalWarnings.length > 0 && <ul className="mt-[0.55rem] mb-0 list-disc pl-[1.1rem] text-[0.82rem] text-muted">
                  {technicalWarnings.map(warning => <li key={warning}>{warning}</li>)}
                </ul>}
              {probe.sources.length > 0 && <div className="mt-[0.7rem] flex flex-col gap-[0.35rem]">
                  {probe.sources.map((source, index) => <div className="flex flex-wrap items-start gap-[0.55rem]" key={`${source.url}-${index}`}>
                      <span className="rounded-full border border-border px-[0.45rem] py-[0.14rem] text-[0.68rem] font-bold tracking-[0.04em] text-muted uppercase">{source.kind}</span>
                      <span className="min-w-0 flex-1 text-[0.76rem] text-muted [overflow-wrap:anywhere]">
                        {displaySourceLabel(source.url)}
                      </span>
                    </div>)}
                </div>}
            </details>}
        </section>}

      {canDownload && <section className="mt-[0.85rem] flex flex-wrap items-center justify-between gap-[0.6rem] rounded-[10px] border border-border bg-panel px-3 py-[0.6rem]" aria-label="Download location">
          <div className="flex min-w-0 flex-1 items-center gap-[0.55rem]">
            <span className="text-[0.75rem] font-[650] tracking-[0.04em] text-muted uppercase">Save to</span>
            <DestinationPicker value={outputDir} onChange={setOutputDirOverride} ariaLabel="Folder for this download" />

            <span className="min-w-0 flex-1 truncate text-left text-[0.78rem] text-muted [direction:rtl]" title={outputDir}>
              {outputDir}
            </span>
          </div>
          <div className="flex gap-[0.4rem]">
            {isCustomOutputDir && <Button variant="ghost" type="button" className="inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50" onClick={() => void setCurrentOutputDirAsDefault()}>

                Make default
              </Button>}
            <Button variant="ghost" type="button" className="inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50" disabled={!outputDir} onClick={() => void openCurrentOutputDir()}>

              Open
            </Button>
          </div>
        </section>}

      {enqueueError && <p className="mt-[0.85rem] mb-0 rounded-lg border border-edge-danger bg-danger/7 px-[0.8rem] py-[0.7rem] text-[0.82rem] text-danger" role="alert">{enqueueError}</p>}

      {probeData?.kind === "playlist" && <section className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="mt-4 mb-2 text-[0.85rem] tracking-[0.05em] text-muted uppercase">Playlist items</h3>
              <p className="m-0 text-[0.8rem] text-muted">
                {selectedPlaylistCount} of {probeData.entries.length} selected
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-[0.45rem]">
              <Button variant="ghost" type="button" className="inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setAllPlaylistSelected(true)}>

                Select all
              </Button>
              <Button variant="ghost" type="button" className="inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setAllPlaylistSelected(false)}>

                Clear
              </Button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 rounded-lg border border-border bg-input/72 p-3 max-sm:items-stretch">
            <div className="flex flex-wrap items-end gap-[0.45rem] max-sm:items-stretch">
              <Label className="text-[0.72rem] font-[650] tracking-[0.04em] text-muted uppercase flex min-w-[92px] flex-col gap-1 max-sm:flex-[1_1_140px]">
                Quality
                <PlaylistSelect
                  className="min-h-[34px]"
                  value={bulkQuality}
                  options={qualityOptionsForType(bulkType)}
                  disabled={isAudioPlaylistType(bulkType)}
                  onValueChange={handleBulkQuality}
                />
              </Label>
              <Label className="text-[0.72rem] font-[650] tracking-[0.04em] text-muted uppercase flex min-w-[92px] flex-col gap-1 max-sm:flex-[1_1_140px]">
                Type
                <PlaylistSelect
                  className="min-h-[34px]"
                  value={bulkType}
                  options={PLAYLIST_TYPES}
                  onValueChange={setBulkType}
                />
              </Label>
              <Button variant="ghost" type="button" className={cn("inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50", "!border-[color-mix(in_srgb,var(--accent)_45%,var(--border))] !bg-[color-mix(in_srgb,var(--accent)_12%,var(--input-bg))] !text-accent")} onClick={applyBulkPlaylistRule}>

                Apply to selected
              </Button>
            </div>
            <div className="flex flex-wrap items-end gap-[0.45rem] max-sm:items-stretch">
              <Label className="text-[0.72rem] font-[650] tracking-[0.04em] text-muted uppercase flex min-w-[92px] flex-col gap-1 max-sm:flex-[1_1_140px]">
                Preset
                <PlaylistSelect
                  className="min-h-[34px]"
                  value={bulkPresetId}
                  options={[
                    { value: "", label: "Choose preset" },
                    ...$presets.map((preset) => ({
                      value: preset.id,
                      label: preset.name,
                    })),
                  ]}
                  onValueChange={setBulkPresetId}
                />
              </Label>
              <Button variant="ghost" type="button" className={cn("inline-flex min-h-[34px] cursor-pointer items-center justify-center rounded-md border border-border bg-transparent px-[0.7rem] py-[0.35rem] text-[0.8rem] font-[650] text-muted hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50", "!border-[color-mix(in_srgb,var(--accent)_45%,var(--border))] !bg-[color-mix(in_srgb,var(--accent)_12%,var(--input-bg))] !text-accent")} onClick={applyBulkPlaylistPreset} disabled={!bulkPresetId}>

                Apply preset
              </Button>
            </div>
          </div>

          <div className="mt-3 grid gap-[0.7rem] rounded-lg border border-border bg-input/72 p-3">
            <Label className="flex cursor-pointer items-start gap-[0.55rem] text-muted">
              <Checkbox className="mt-[0.2rem]" checked={playlistSubfolder} onCheckedChange={setPlaylistSubfolder} />

              <span className="grid gap-[0.16rem]">
                <strong className="text-[0.82rem] text-text">Save in a playlist subfolder</strong>
                <small className="text-[0.74rem] text-muted">Keep this collection together inside the output directory.</small>
              </span>
            </Label>
            <div className="grid grid-cols-2 gap-[0.65rem] max-sm:grid-cols-1">
              {playlistSubfolder && <Label className="grid gap-1 text-[0.72rem] font-[650] tracking-[0.04em] text-muted uppercase">
                  Folder name
                  <Input className="min-h-[34px] rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] min-w-0 w-full normal-case tracking-normal text-text" dir="auto" value={playlistFolderName} onChange={event => setPlaylistFolderName(event.currentTarget.value)} placeholder="Playlist title" />

                </Label>}
              <Label className="grid gap-1 text-[0.72rem] font-[650] tracking-[0.04em] text-muted uppercase">
                File template
                <Input className="min-h-[34px] rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] min-w-0 w-full normal-case tracking-normal text-text" value={playlistFileTemplate} onChange={event => setPlaylistFileTemplate(event.currentTarget.value)} placeholder="{index} - %(title)s [%(id)s].%(ext)s" />

              </Label>
            </div>
            <p className="m-0 min-w-0 truncate text-[0.74rem] text-muted">
              Preview: <code className="text-text">{playlistOutputTemplate({
                fallbackTemplate: null,
                requestedTemplate: playlistFileTemplate,
                folderName: playlistFolderName,
                useSubfolder: playlistSubfolder,
                index: 0,
                total: probeData.entries.length,
              })}</code>
            </p>
          </div>

          <div className="mt-3 max-h-[min(46vh,520px)] overflow-auto rounded-lg border border-border bg-input [scrollbar-gutter:stable]" aria-label="Playlist items">
            {probeData.entries.map((entry, index) => {
          const choice = choiceAt(index);
          return <article className={cn("grid grid-cols-[48px_minmax(0,1fr)] gap-x-3 gap-y-2 border-b border-border px-3 py-[0.65rem] last:border-b-0 [grid-template-areas:'check_main''thumb_main'] has-[.playlist-thumb]:grid-cols-[48px_84px_minmax(0,1fr)] has-[.playlist-thumb]:[grid-template-areas:'check_thumb_main'] max-sm:!grid-cols-[42px_minmax(0,1fr)] max-sm:![grid-template-areas:'check_main']", !choice.selected && "opacity-55")} key={entry.url + index}>

                  <Label className="flex min-h-[34px] items-center gap-[0.45rem] text-[0.78rem] tabular-nums text-muted [grid-area:check]">
                    <Checkbox checked={choice.selected} onCheckedChange={checked => updatePlaylistChoice(index, {
                selected: checked
              })} />

                    <span>{index + 1}</span>
                  </Label>
                  {entry.thumbnail && <img className="playlist-thumb h-12 w-[84px] rounded-md border border-border object-cover [grid-area:thumb] max-sm:hidden" src={entry.thumbnail} alt="" />}
                  <div className="min-w-0 [grid-area:main]">
                    <div className="truncate leading-[1.35] font-[650]" dir="auto">
                      {entry.title ?? summarizeUrl(entry.url)}
                    </div>
                    <div className="mt-[0.2rem] flex flex-wrap gap-2 text-[0.78rem] text-muted">
                      {entry.duration != null && <span>{formatDuration(entry.duration)}</span>}
                      {entry.uploader && <span>{entry.uploader}</span>}
                    </div>
                    <div className="mt-2 grid max-w-[540px] grid-cols-[minmax(135px,1.2fr)_minmax(88px,0.7fr)_minmax(88px,0.7fr)] items-center gap-[0.45rem] max-sm:max-w-none max-sm:grid-cols-2">
                      <PlaylistSelect
                        className="min-h-[34px] w-full min-w-0"
                        value={choice.mode}
                        options={[
                          { value: "rule", label: "Quality/type" },
                          { value: "preset", label: "Preset" },
                          { value: "custom", label: "Custom format" },
                        ]}
                        onValueChange={(mode: PlaylistMode) =>
                          updatePlaylistChoice(index, { mode })
                        }
                      />

                      {choice.mode === "rule" ? <>
                          <PlaylistSelect
                            className="min-h-[34px] w-full min-w-0"
                            value={choice.quality}
                            options={qualityOptionsForType(choice.type)}
                            disabled={isAudioPlaylistType(choice.type)}
                            onValueChange={(quality: PlaylistQuality) =>
                              updatePlaylistChoice(index, { quality })
                            }
                          />
                          <PlaylistSelect
                            className="min-h-[34px] w-full min-w-0"
                            value={choice.type}
                            options={PLAYLIST_TYPES}
                            onValueChange={(type: PlaylistType) =>
                              updatePlaylistChoice(index, { type })
                            }
                          />
                        </> : choice.mode === "preset" ? <PlaylistSelect
                          className="min-h-[34px] w-full min-w-0"
                          value={choice.presetId}
                          options={[
                            { value: "", label: "Default preset" },
                            ...$presets.map((preset) => ({
                              value: preset.id,
                              label: preset.name,
                            })),
                          ]}
                          onValueChange={(presetId) =>
                            updatePlaylistChoice(index, { presetId })
                          }
                        /> : <Input className="min-h-[34px] rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] text-inherit col-span-2 w-full min-w-0 max-sm:col-span-full" value={choice.customFormat} placeholder="yt-dlp format, e.g. bv*[height<=720]+ba/b" onInput={event => updatePlaylistChoice(index, {
                  customFormat: event.currentTarget.value
                })} />}

                      <DestinationPicker className="min-w-0" value={choice.outputDir} onChange={dir => updatePlaylistChoice(index, {
                  outputDir: dir === outputDir ? "" : dir
                })} inheritLabel={`Folder: ${folderLabel(outputDir)}`} inheritDir={outputDir} ariaLabel={`Download folder for item ${index + 1}`} />

                    </div>
                  </div>
                </article>;
        })}
          </div>

          <div className="sticky bottom-0 z-2 mt-3 flex items-center justify-between gap-3 rounded-lg border border-border bg-[color-mix(in_srgb,var(--panel)_94%,transparent)] px-3 py-[0.65rem] shadow-[0_-10px_24px_color-mix(in_srgb,#000_12%,transparent)]">
            <span className="text-[0.8rem] font-[650] text-muted">{selectedPlaylistCount} selected</span>
            <Button variant="ghost" className={cn("cursor-pointer rounded-lg bg-accent px-[1.2rem] py-[0.6rem] font-semibold text-accent-contrast disabled:cursor-not-allowed disabled:opacity-50", "self-center")} onClick={enqueueSelectedPlaylist} disabled={selectedPlaylistCount === 0 || queueing}>

              {queueing ? "Checking output…" : "Queue selected videos"}
            </Button>
          </div>
        </section>}

      {probeData?.kind === "video" && visibleFormats.length > 0 && canDownload && (
        <FormatChooser
          formats={sortedFormats}
          activeFormat={activeFormat}
          recommendedId={recommendedId}
          filter={formatFilter}
          sort={sortCol}
          ascending={sortAsc}
          nativeExtraction={isNativeExtraction}
          busy={queueing}
          onFilterChange={setFormatFilter}
          onSortChange={toggleSort}
          onSelect={setSelectedFormat}
          onDownload={enqueueWithFormat}
        />
      )}

      {probeData?.kind === "video" && visibleFormats.length === 0 && canDownload && <section className="mt-4">
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 ">
              <h3 className="mt-4 mb-2 text-[0.85rem] tracking-[0.05em] text-muted uppercase">Single stream</h3>
            </div>
            <div className="flex items-center justify-between gap-3 max-sm:flex-col max-sm:items-stretch">
              <span className="truncate text-[0.84rem] text-muted">
                This site offers one stream — yt-dlp picks the best available.
              </span>
              <Button variant="ghost" className="cursor-pointer rounded-lg bg-accent px-[1.2rem] py-[0.6rem] font-semibold text-accent-contrast disabled:cursor-not-allowed disabled:opacity-50" onClick={enqueueDefaultFormat} disabled={queueing}>

                {queueing ? "Checking output…" : "Download"}
              </Button>
            </div>
          </section>}
    </div>;
}
