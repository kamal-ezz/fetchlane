import { useMemo, useRef, useState } from "react";
import type { ExtractionResult, JobSpec, ProbeFormat } from "@/lib/types";
import { hostLabel } from "@/lib/format";
import { errorMessage } from "@/lib/errors";
import { enqueueJob } from "@/stores/downloads";
import { setDefaultOutputDir, settings } from "@/stores/settings";
import { useStore } from "@/stores/store";
import { api } from "@/lib/api";
import { SafeRemoteImage } from "@/components/SafeRemoteImage";
import DestinationPicker from "@/features/downloads/DestinationPicker";
import PlaylistPanel from "@/features/downloads/PlaylistPanel";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import {
  audioCodecLabel,
  bestSize,
  displaySourceLabel,
  hasAudio,
  hasVideo,
  isCompatible,
  preferFormat,
  resolutionHeight as resHeight,
  summarizeUrl,
  videoCodecLabel,
} from "@/features/downloads/probe-format";
import FormatChooser, {
  type FormatFilter,
  type FormatSort,
} from "@/features/downloads/FormatChooser";
import { nativeDownloadSource } from "@/features/downloads/native-source";
import {
  backendLabel,
  capabilityDotColor,
  ProbeSummary,
} from "@/features/downloads/ProbeHeader";

interface Props {
  probe: ExtractionResult;
  onClear: () => void;
}

export default function ProbeView({ probe, onClear }: Props) {
  const probeKey = `${probe.requestedUrl}|${probe.probe?.kind ?? "none"}|${probe.probe?.kind === "playlist" ? probe.probe.entries.length : 0}`;
  return <ProbeSession key={probeKey} probe={probe} onClear={onClear} />;
}

function ProbeSession({ probe, onClear }: Props) {
  const $settings = useStore(settings);
  const probeData = probe.probe;
  const [selectedFormat, setSelectedFormat] = useState<string>("");
  const [outputDirOverride, setOutputDirOverride] = useState("");
  const [sortCol, setSortCol] = useState<FormatSort>("default");
  const [sortAsc, setSortAsc] = useState(false);
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("all");
  const [showTechnical, setShowTechnical] = useState(false);
  const [enqueueError, setEnqueueError] = useState<string | null>(null);
  const [queueing, setQueueing] = useState(false);
  const queueingRef = useRef(false);
  const outputDir = outputDirOverride || $settings.outputDir;
  const isCustomOutputDir = Boolean(
    outputDirOverride && outputDirOverride !== $settings.outputDir,
  );
  const isYtdlpExtraction = probe.backend === "ytdlp";
  const hasResolvedSources = probe.sources.length > 0;
  const canDownload = !!probeData && (isYtdlpExtraction || hasResolvedSources);
  const technicalWarnings = useMemo(
    () =>
      Array.from(new Set(probe.warnings.filter((warning) => warning.trim()))),
    [probe.warnings],
  );
  const displayTitle = useMemo(() => {
    if (probeData?.title?.trim()) return probeData.title.trim();
    return summarizeUrl(probe.requestedUrl);
  }, [probeData, probe.requestedUrl]);
  const displaySubline = probeData?.uploader
    ? probeData.uploader
    : hostLabel(probe.requestedUrl);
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
  }, [probe.sources]);
  const sourceChips = useMemo(() => {
    if (probe.backend === "ytdlp") return [];
    const chips: string[] = [];
    const kinds = new Set(probe.sources.map((source) => source.kind));
    if (kinds.has("hls")) chips.push("HLS");
    else if (kinds.has("dash")) chips.push("DASH");
    else if (probe.sources.length) chips.push("Direct");
    if (probe.sources.length > 1) {
      chips.push(`${probe.sources.length} variants`);
    }
    chips.push(
      probe.backend === "browser"
        ? "Browser-assisted"
        : backendLabel(probe.backend),
    );
    return chips;
  }, [probe.sources, probe.backend]);
  const visibleFormats = useMemo(() => {
    const all = probeData?.formats ?? [];
    const eligible = all.filter((f) => {
      if (f.ext === "mhtml") return false;
      return isYtdlpExtraction && all.length > 1
        ? hasVideo(f) || hasAudio(f)
        : true;
    });
    if (!isYtdlpExtraction) return eligible;
    const byKey = new Map<string, ProbeFormat>();
    for (const f of eligible) {
      const key = hasVideo(f)
        ? `v|${resHeight(f.resolution)}|${f.ext}|${videoCodecLabel(f)}|${f.fps ?? ""}`
        : `a|${f.ext}|${audioCodecLabel(f)}`;
      const current = byKey.get(key);
      if (!current || preferFormat(f, current)) byKey.set(key, f);
    }
    return [...byKey.values()];
  }, [probeData, isYtdlpExtraction]);
  const recommendedId = useMemo(() => {
    const video = visibleFormats.filter(hasVideo);
    if (!video.length) return visibleFormats[0]?.formatId ?? null;
    const byHeightDesc = (a: ProbeFormat, b: ProbeFormat) =>
      resHeight(b.resolution) - resHeight(a.resolution);
    const compat1080 = video
      .filter((f) => isCompatible(f) && resHeight(f.resolution) <= 1080)
      .sort(byHeightDesc);
    if (compat1080.length) return compat1080[0].formatId;
    const mp4 = video.filter((f) => f.ext === "mp4").sort(byHeightDesc);
    if (mp4.length) return mp4[0].formatId;
    return [...video].sort(byHeightDesc)[0].formatId;
  }, [visibleFormats]);
  function toggleSort(col: "resolution" | "size") {
    if (sortCol === col) setSortAsc((prev) => !prev);
    else {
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
  }, [visibleFormats, formatFilter, sortCol, sortAsc, recommendedId]);
  const activeFormat = useMemo(() => {
    const ids = new Set(sortedFormats.map((f) => f.formatId));
    if (selectedFormat && ids.has(selectedFormat)) return selectedFormat;
    if (recommendedId && ids.has(recommendedId)) return recommendedId;
    return "";
  }, [sortedFormats, selectedFormat, recommendedId]);
  function resolvedUrlForFormat(formatId: string): string | null {
    return (
      probe.sources.find((source) => source.formatId === formatId)?.url ?? null
    );
  }
  function downloadEngineForFormat(formatId?: string) {
    const source = formatId
      ? probe.sources.find((candidate) => candidate.formatId === formatId)
      : probe.sources[0];
    if (source?.kind === "direct") return "direct" as const;
    return source?.kind === "hls" ? ("hls" as const) : ("ytdlp" as const);
  }
  function requestContextForFormat(formatId?: string) {
    const source = formatId
      ? probe.sources.find((candidate) => candidate.formatId === formatId)
      : probe.sources[0];
    return source?.kind === "direct" || source?.kind === "hls"
      ? source.requestContext
      : undefined;
  }
  function preferredDownloadUrl(): string {
    const fallbackUrl = probeData?.originalUrl ?? probe.requestedUrl;
    return probe.backend === "ytdlp"
      ? fallbackUrl
      : (probe.sources[0]?.url ?? fallbackUrl);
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
  function queueSpecs(specs: JobSpec[]) {
    return runQueueAction(async () => {
      const resolved: JobSpec[] = [];
      for (let index = 0; index < specs.length; index += 4) {
        const batch = await Promise.all(
          specs.slice(index, index + 4).map(async (spec) => {
            if (probe.backend === "ytdlp") return spec;
            const entry = await api.probeUrl(spec.url);
            const source = nativeDownloadSource(entry);
            if (!source) {
              throw new Error(
                `${entry.probe?.title ?? spec.title ?? "Playlist item"} has no native download stream.`,
              );
            }
            return {
              ...spec,
              url: source.url,
              format: null,
              presetId: null,
              extraArgs: [],
              downloadEngine: source.kind,
              requestContext: source.requestContext,
            } satisfies JobSpec;
          }),
        );
        resolved.push(...batch);
      }
      for (const spec of resolved) await enqueueJob(spec);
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
        collection: null,
        downloadEngine: downloadEngineForFormat(),
        requestContext: requestContextForFormat(),
      };
      await enqueueJob(spec);
    });
  }
  async function enqueueWithFormat() {
    if (!activeFormat || !probeData) return;
    await runQueueAction(async () => {
      const selected = visibleFormats.find(
        (format) => format.formatId === activeFormat,
      );
      const selectedUrl =
        resolvedUrlForFormat(activeFormat) ?? preferredDownloadUrl();
      const requiredBytes = bestSize(
        selected ?? {
          filesize: null,
          filesizeApprox: null,
        },
      );
      const needsAudio = selected && hasVideo(selected) && !hasAudio(selected);
      const formatString = needsAudio
        ? `${activeFormat}+bestaudio/${activeFormat}`
        : activeFormat;
      const downloadEngine = downloadEngineForFormat(activeFormat);
      const spec: JobSpec = {
        url: selectedUrl,
        format: downloadEngine === "ytdlp" ? formatString : null,
        outputTemplate: "%(title)s [%(id)s].%(ext)s",
        outputDir,
        presetId: null,
        extraArgs: [],
        title: probeData.title,
        playlistItems: null,
        collection: null,
        downloadEngine,
        requestContext: requestContextForFormat(activeFormat),
      };
      await enqueueJob(spec, requiredBytes);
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
  return (
    <div className="mt-[1.35rem]">
      <header className="flex min-w-0 items-center gap-[0.9rem] max-panel:items-start">
        {probeData?.thumbnail && (
          <SafeRemoteImage
            className="h-12 w-[84px] shrink-0 rounded-md border border-border object-cover"
            src={probeData.thumbnail}
            alt=""
          />
        )}
        <div className="min-w-0 flex-1">
          <h2
            className="mt-0 mb-[0.3rem] line-clamp-2 text-title leading-[1.4] tracking-normal"
            dir="auto"
          >
            {displayTitle}
          </h2>
          <p className="m-0 flex flex-wrap items-center gap-[0.45rem] text-body text-muted">
            {displaySubline ? <bdi>{displaySubline}</bdi> : null}
            <ProbeSummary
              probeData={probeData}
              capabilityKind={probe.capability.kind}
            />
          </p>
          {sourceChips.length > 0 && (
            <div
              className="mt-[0.65rem] flex flex-wrap gap-[0.4rem]"
              role="group"
              aria-label="Detected stream summary"
            >
              {sourceChips.map((chip) => (
                <span
                  key={chip}
                  className="rounded-full bg-hover/75 px-[0.55rem] py-[0.18rem] text-mini font-semibold text-muted"
                >
                  {chip}
                </span>
              ))}
            </div>
          )}
        </div>
        <Button variant="outline" size="toolbar" onClick={onClear}>
          Cancel
        </Button>
      </header>

      {(!canDownload || technicalWarnings.length > 0 || hasResolvedSources) && (
        <section className="mt-4" aria-label="Probe result">
          {!canDownload && (
            <div className="flex items-center gap-[0.8rem] border-b border-border py-[0.95rem] max-panel:flex-wrap max-panel:items-start">
              <span
                className={cn(
                  "size-[0.62rem] shrink-0 rounded-full",
                  capabilityDotColor(probe.capability.kind),
                )}
                aria-hidden="true"
              ></span>
              <div className="min-w-0 flex-1">
                <strong className="mb-[0.2rem] block">
                  {capabilityTitle()}
                </strong>
                <p className="m-0 text-compact text-muted">
                  {probe.capability.reason ??
                    "Fetchlane finished checking this URL."}
                </p>
              </div>
            </div>
          )}

          {(technicalWarnings.length > 0 || hasResolvedSources) && (
            <details
              className="pt-3"
              open={showTechnical}
              onToggle={(event) =>
                setShowTechnical(
                  (event.currentTarget as HTMLDetailsElement).open,
                )
              }
            >
              <summary className="cursor-pointer list-none text-compact font-semibold text-muted hover:text-text">
                {isYtdlpExtraction ? "Technical details" : "How this was found"}
              </summary>
              {canDownload && resolvedSourceSummary && (
                <p className="mt-[0.55rem] mb-0 text-compact text-muted">
                  {resolvedSourceSummary} Resolved via{" "}
                  {backendLabel(probe.backend)}.
                </p>
              )}
              {technicalWarnings.length > 0 && (
                <ul className="mt-[0.55rem] mb-0 list-disc pl-[1.1rem] text-compact text-muted">
                  {technicalWarnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
              {probe.sources.length > 0 && (
                <div className="mt-[0.7rem] flex flex-col gap-[0.35rem]">
                  {probe.sources.map((source) => (
                    <div
                      className="flex flex-wrap items-start gap-[0.55rem]"
                      key={source.url}
                    >
                      <span className="rounded-full border border-border px-[0.45rem] py-[0.14rem] text-micro font-bold tracking-[0.04em] text-muted uppercase">
                        {source.kind}
                      </span>
                      <span className="min-w-0 flex-1 text-mini text-muted [overflow-wrap:anywhere]">
                        {displaySourceLabel(source.url)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </details>
          )}
        </section>
      )}

      {canDownload && (
        <section
          className="mt-[0.85rem] flex flex-wrap items-center justify-between gap-[0.6rem] rounded-[10px] border border-border bg-panel px-3 py-[0.6rem]"
          aria-label="Download location"
        >
          <div className="flex min-w-0 flex-1 items-center gap-[0.55rem]">
            <span className="text-mini font-semibold tracking-[0.04em] text-muted uppercase">
              Save to
            </span>
            <DestinationPicker
              value={outputDir}
              onChange={setOutputDirOverride}
              ariaLabel="Folder for this download"
            />

            <span
              className="min-w-0 flex-1 truncate text-left text-compact text-muted [direction:rtl]"
              title={outputDir}
            >
              {outputDir}
            </span>
          </div>
          <div className="flex gap-[0.4rem]">
            {isCustomOutputDir && (
              <Button
                variant="chip"
                size="toolbar"
                type="button"
                onClick={() => void setCurrentOutputDirAsDefault()}
              >
                Make default
              </Button>
            )}
            <Button
              variant="chip"
              size="toolbar"
              type="button"
              disabled={!outputDir}
              onClick={() => void openCurrentOutputDir()}
            >
              Open
            </Button>
          </div>
        </section>
      )}

      {enqueueError && (
        <p
          className="mt-[0.85rem] mb-0 rounded-lg border border-edge-danger bg-danger/7 px-[0.8rem] py-[0.7rem] text-compact text-danger"
          role="alert"
        >
          {enqueueError}
        </p>
      )}

      {probeData?.kind === "playlist" && (
        <PlaylistPanel
          playlist={probeData}
          outputDir={outputDir}
          busy={queueing}
          onQueue={(specs) => void queueSpecs(specs)}
        />
      )}

      {probeData?.kind === "video" &&
        visibleFormats.length > 0 &&
        canDownload && (
          <FormatChooser
            formats={sortedFormats}
            activeFormat={activeFormat}
            recommendedId={recommendedId}
            filter={formatFilter}
            sort={sortCol}
            ascending={sortAsc}
            nativeExtraction={isYtdlpExtraction}
            busy={queueing}
            onFilterChange={setFormatFilter}
            onSortChange={toggleSort}
            onSelect={setSelectedFormat}
            onDownload={enqueueWithFormat}
          />
        )}

      {probeData?.kind === "video" &&
        visibleFormats.length === 0 &&
        canDownload && (
          <section className="mt-4">
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 ">
              <h3 className="mt-4 mb-2 text-compact tracking-[0.05em] text-muted uppercase">
                Single stream
              </h3>
            </div>
            <div className="flex items-center justify-between gap-3 max-sm:flex-col max-sm:items-stretch">
              <span className="truncate text-compact text-muted">
                This site offers one stream — yt-dlp picks the best available.
              </span>
              <Button
                size="cta"
                onClick={enqueueDefaultFormat}
                disabled={queueing}
              >
                {queueing ? "Checking output…" : "Download"}
              </Button>
            </div>
          </section>
        )}
    </div>
  );
}
