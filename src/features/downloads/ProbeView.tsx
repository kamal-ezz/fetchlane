import { useMemo, useRef, useState } from "react";
import type { ExtractionResult, JobSpec, ProbeFormat } from "@/lib/types";
import { hostLabel } from "@/lib/format";
import { actionProblem, errorMessage } from "@/lib/errors";
import { enqueueJob, enqueueJobs } from "@/stores/downloads";
import {
  rememberDownloadQuality,
  setDefaultOutputDir,
  settings,
} from "@/stores/settings";
import { formatBytes } from "@/lib/format";
import DownloadQualityFields from "@/features/downloads/DownloadQualityFields";
import { useStore } from "zustand";
import { api } from "@/lib/api";
import { SafeRemoteImage } from "@/components/SafeRemoteImage";
import DestinationPicker from "@/features/downloads/DestinationPicker";
import {
  DEFAULT_OUTPUT_TEMPLATE,
  resolveDownloadQuality,
} from "./playlist-options";
import { StorageWarning } from "./StorageEstimate";
import PlaylistPanel from "@/features/downloads/PlaylistPanel";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import {
  bestSize,
  distinctFormats,
  estimateDownload,
  formatSelector,
  hasAudio,
  hasVideo,
  recommendedFormatId,
  sortFormats,
  summarizeUrl,
} from "@/features/downloads/probe-format";
import FormatChooser, {
  type FormatFilter,
  type FormatSort,
} from "@/features/downloads/FormatChooser";
import {
  capabilityDotColor,
  ProbeSummary,
} from "@/features/downloads/ProbeHeader";

interface Props {
  probe: ExtractionResult;
  onClear: () => void;
}

function passesFilter(format: ProbeFormat, filter: FormatFilter): boolean {
  if (filter === "all") return true;
  if (filter === "audio") return !hasVideo(format) && hasAudio(format);
  return format.ext === filter;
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
  // Most downloads only need a quality and type; the format table is there
  // for picking one exact stream.
  const [quality, setQuality] = useState($settings.downloadQuality);
  const [exactFormat, setExactFormat] = useState(false);
  const [enqueueError, setEnqueueError] = useState<string | null>(null);
  const [queueing, setQueueing] = useState(false);
  const queueingRef = useRef(false);
  const outputDir = outputDirOverride || $settings.outputDir;
  const isCustomOutputDir = Boolean(
    outputDirOverride && outputDirOverride !== $settings.outputDir,
  );
  const canDownload = !!probeData;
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
    if (probe.capability.title) return probe.capability.title;
    if (probe.capability.kind === "drm") return "DRM-protected media";
    if (probe.capability.kind === "auth") return "Authentication required";
    if (probe.capability.kind === "blocked") return "Access blocked";
    if (probe.capability.kind === "unsupported") return "Media unavailable";
    return "Download needs attention";
  }
  const visibleFormats = useMemo(
    () => distinctFormats(probeData?.formats ?? []),
    [probeData],
  );
  const recommendedId = useMemo(
    () => recommendedFormatId(visibleFormats),
    [visibleFormats],
  );
  function toggleSort(col: "resolution" | "size") {
    // The same column flips direction; a new one starts descending.
    setSortAsc((prev) => sortCol === col && !prev);
    setSortCol(col);
  }
  const sortedFormats = useMemo(() => {
    return sortFormats(
      visibleFormats.filter((format) => passesFilter(format, formatFilter)),
      { sort: sortCol, ascending: sortAsc, recommendedId },
    );
  }, [visibleFormats, formatFilter, sortCol, sortAsc, recommendedId]);
  const activeFormat = useMemo(
    () =>
      sortedFormats.find((format) => format.formatId === selectedFormat) ??
      sortedFormats.find((format) => format.formatId === recommendedId),
    [sortedFormats, selectedFormat, recommendedId],
  );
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
    return runQueueAction(() => enqueueJobs(specs).then(() => undefined));
  }
  async function enqueueVideo(
    format: string | null,
    requiredBytes: number | null = null,
    extraArgs: string[] = [],
  ) {
    if (!probeData) return;
    await runQueueAction(async () => {
      await enqueueJob(
        {
          url: probeData.originalUrl,
          format,
          outputTemplate: DEFAULT_OUTPUT_TEMPLATE,
          outputDir,
          extraArgs,
          title: probeData.title,
          playlistItems: null,
          referer: probeData.referer ?? null,
          sourcePage: probeData.referer ? probe.requestedUrl : undefined,
          collection: null,
        },
        requiredBytes,
      );
    });
  }
  function enqueueDefaultFormat() {
    return enqueueVideo(null);
  }
  const estimate = useMemo(
    () => estimateDownload(visibleFormats, quality),
    [visibleFormats, quality],
  );
  const estimatedBytes =
    exactFormat && activeFormat ? bestSize(activeFormat) : estimate?.bytes;
  function enqueueWithQuality() {
    const { format, extraArgs } = resolveDownloadQuality(quality);
    void rememberDownloadQuality(quality);
    // yt-dlp resolves the selector at download time, including its fallbacks.
    return enqueueVideo(format, null, extraArgs);
  }
  function enqueueWithFormat() {
    if (activeFormat) {
      return enqueueVideo(formatSelector(activeFormat), bestSize(activeFormat));
    }
  }
  async function runOutputDirAction(action: () => Promise<unknown>) {
    setEnqueueError(null);
    const problem = await actionProblem(action);
    if (problem) setEnqueueError(problem);
  }
  const setCurrentOutputDirAsDefault = () =>
    runOutputDirAction(() => setDefaultOutputDir(outputDir));
  const openCurrentOutputDir = () =>
    runOutputDirAction(() => api.openFolder(outputDir));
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
            {probeData && (
              <ProbeSummary
                probeData={probeData}
                capabilityKind={probe.capability.kind}
              />
            )}
          </p>
        </div>
        <Button variant="outline" size="toolbar" onClick={onClear}>
          Cancel
        </Button>
      </header>

      {(!canDownload || technicalWarnings.length > 0) && (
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

          {technicalWarnings.length > 0 && (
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
                Technical details
              </summary>
              <ul className="mt-[0.55rem] mb-0 list-disc pl-[1.1rem] text-compact text-muted">
                {technicalWarnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {canDownload && (
        <section
          className="mt-5 flex flex-wrap items-center justify-between gap-3 border-y border-border py-3"
          aria-label="Download location"
        >
          <div className="flex min-w-0 flex-1 items-center gap-[0.55rem] max-sm:basis-full max-sm:flex-wrap">
            <span className="shrink-0 text-compact text-muted">Save to</span>
            <DestinationPicker
              value={outputDir}
              onChange={setOutputDirOverride}
              ariaLabel="Folder for this download"
              className="min-w-0 flex-1"
              triggerClassName="max-sm:min-w-0"
            />
          </div>
          <div className="flex gap-[0.4rem] max-sm:ml-auto">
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

      {probeData?.kind === "video" && !!estimatedBytes && (
        <StorageWarning folders={new Map([[outputDir, estimatedBytes]])} />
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
        canDownload &&
        !exactFormat && (
          <section className="mt-5" aria-label="Download options">
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-3 max-sm:grid-cols-2">
              <DownloadQualityFields
                value={quality}
                onChange={setQuality}
                labelSuffix="for this video"
                disabled={queueing}
              />
              <Button
                size="cta"
                className="max-sm:col-span-full"
                onClick={() => void enqueueWithQuality()}
                disabled={queueing}
              >
                {queueing ? "Checking output…" : "Download"}
              </Button>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-compact text-muted">
              <span role="status">
                {estimate
                  ? `About ${estimate.label}${estimate.bytes ? `, ${formatBytes(estimate.bytes)}` : ""}`
                  : "yt-dlp picks the closest match."}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="text-muted"
                onClick={() => setExactFormat(true)}
              >
                Choose an exact format…
              </Button>
            </div>
          </section>
        )}

      {probeData?.kind === "video" &&
        visibleFormats.length > 0 &&
        canDownload &&
        exactFormat && (
          <FormatChooser
            onBack={() => setExactFormat(false)}
            formats={sortedFormats}
            activeFormat={activeFormat?.formatId ?? ""}
            recommendedId={recommendedId}
            filter={formatFilter}
            sort={sortCol}
            ascending={sortAsc}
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
              <h3 className="text-body font-medium">Single stream</h3>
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
