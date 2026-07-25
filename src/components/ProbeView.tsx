import { useMemo, useRef, useState } from "react";
import type {
  ExtractionResult,
  ProbeFormat,
  JobSpec,
} from "../lib/types";
import {
  errorMessage,
  folderLabel,
  formatBytes,
  formatDuration,
  hostLabel,
} from "../lib/format";
import {
  enqueueJob,
  presets,
  setDefaultOutputDir,
  settings,
  useStore,
} from "../lib/stores";
import { api } from "../lib/api";
import { presetExtraArgs } from "../lib/preset-args";
import DestinationPicker from "./DestinationPicker";
import "./ProbeView.css";

interface Props {
  probe: ExtractionResult;
  onClear: () => void;
}

type FormatFilter = "all" | "mp4" | "webm" | "audio";
type PlaylistQuality =
  | "best"
  | "2160"
  | "1440"
  | "1080"
  | "720"
  | "480"
  | "360"
  | "audio";
type PlaylistType = "mp4" | "webm" | "source" | "mp3" | "m4a";
type PlaylistMode = "rule" | "preset" | "custom";
interface PlaylistChoice {
  selected: boolean;
  mode: PlaylistMode;
  quality: PlaylistQuality;
  type: PlaylistType;
  presetId: string;
  customFormat: string;
  /** Per-item folder override; "" inherits the playlist's destination. */
  outputDir: string;
}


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

const FORMAT_FILTERS: { key: FormatFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "mp4", label: "MP4" },
  { key: "webm", label: "WEBM" },
  { key: "audio", label: "Audio" },
];

function bestSize(f: { filesize: number | null; filesizeApprox: number | null }) {
  return f.filesize ?? f.filesizeApprox;
}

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
  // Fallback sources (page-discovered streams) carry no codec info; show
  // their kind (Direct/HLS/DASH) instead of a bogus dash.
  if (!hasVideo(f)) return hasAudio(f) ? "Audio" : (f.resolution ?? "—");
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
    outputDir: "",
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

function isCompatible(f: ProbeFormat): boolean {
  const v = vcodecShort(f);
  const a = acodecShort(f);
  return f.ext === "mp4" && v === "H264" && (a === null || a === "AAC");
}

/**
 * Prefer the better of two rows that collapse to the same quality/container/
 * codec: progressive (audio already included) avoids a merge, then higher
 * bitrate or size wins.
 */
function preferFormat(a: ProbeFormat, b: ProbeFormat): boolean {
  const aCombined = hasVideo(a) && hasAudio(a);
  const bCombined = hasVideo(b) && hasAudio(b);
  if (aCombined !== bCombined) return aCombined;
  return (
    (a.tbr ?? a.abr ?? bestSize(a) ?? 0) > (b.tbr ?? b.abr ?? bestSize(b) ?? 0)
  );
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

export default function ProbeView({ probe, onClear }: Props) {
  const $presets = useStore(presets);
  const $settings = useStore(settings);

  const probeData = probe.probe;

  const [selectedFormat, setSelectedFormat] = useState<string>("");
  // "" follows the default folder, so changing the default in Settings or the
  // topbar still moves an untouched probe's destination.
  const [outputDirOverride, setOutputDirOverride] = useState("");
  const [playlistChoices, setPlaylistChoices] = useState<
    Record<string, PlaylistChoice>
  >({});
  const [playlistStateKey, setPlaylistStateKey] = useState("");
  const [bulkQuality, setBulkQuality] = useState<PlaylistQuality>("1080");
  const [bulkType, setBulkTypeState] = useState<PlaylistType>("mp4");
  const [bulkPresetId, setBulkPresetId] = useState("");
  const [playlistSubfolder, setPlaylistSubfolder] = useState(false);
  const [playlistFolderName, setPlaylistFolderName] = useState("Playlist");
  const [playlistFileTemplate, setPlaylistFileTemplate] = useState(
    "{index} - %(title)s [%(id)s].%(ext)s",
  );
  const [sortCol, setSortCol] = useState<"default" | "resolution" | "size">(
    "default",
  );
  const [sortAsc, setSortAsc] = useState(false);
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("all");
  const [showTechnical, setShowTechnical] = useState(false);
  const [enqueueError, setEnqueueError] = useState<string | null>(null);
  const [queueing, setQueueing] = useState(false);
  const queueingRef = useRef(false);

  // Reset playlist state when the probed playlist changes. Done during render
  // so children never see stale choices.
  const currentPlaylistKey =
    probeData?.kind === "playlist"
      ? `${probeData.originalUrl}|${probeData.entries.length}`
      : "";
  if (currentPlaylistKey !== playlistStateKey) {
    const next: Record<string, PlaylistChoice> = {};
    if (probeData?.kind === "playlist") {
      probeData.entries.forEach((_, index) => {
        next[playlistKey(index)] = defaultPlaylistChoice();
      });
    }
    setPlaylistStateKey(currentPlaylistKey);
    setPlaylistChoices(next);
    setPlaylistFolderName(
      probeData?.kind === "playlist" && probeData.title?.trim()
        ? probeData.title.trim()
        : "Playlist",
    );
    setPlaylistFileTemplate("{index} - %(title)s [%(id)s].%(ext)s");
  }

  const outputDir = outputDirOverride || $settings.outputDir;
  const isCustomOutputDir = Boolean(
    outputDirOverride && outputDirOverride !== $settings.outputDir,
  );

  const isNativeExtraction = probe.backend === "ytdlp";
  const hasResolvedSources = probe.sources.length > 0;
  const canDownload = !!probeData && (isNativeExtraction || hasResolvedSources);
  const technicalWarnings = useMemo(
    () => Array.from(new Set(probe.warnings.filter((warning) => warning.trim()))),
    [probe.warnings],
  );

  const displayTitle = useMemo(() => {
    if (probeData?.title?.trim()) return probeData.title.trim();
    return summarizeUrl(probe.requestedUrl);
  }, [probeData, probe.requestedUrl]);

  const displaySubline = probeData?.uploader
    ? probeData.uploader
    : hostLabel(probe.requestedUrl);

  function backendLabel(): string {
    if (probe.backend === "browser") return "browser assist";
    if (probe.backend === "ajax") return "player handoff";
    if (probe.backend === "generic") return "page source";
    if (probe.backend === "adapter") return "site adapter";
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
    // Native yt-dlp extraction is the normal case; a chip would be noise.
    if (probe.backend === "ytdlp") return [];
    const chips: string[] = [];
    const kinds = new Set(probe.sources.map((source) => source.kind));
    if (kinds.has("hls")) chips.push("HLS");
    else if (kinds.has("dash")) chips.push("DASH");
    else if (probe.sources.length) chips.push("Direct");
    if (probe.sources.length > 1) {
      chips.push(`${probe.sources.length} variants`);
    }
    chips.push(probe.backend === "browser" ? "Browser-assisted" : backendLabel());
    return chips;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probe.sources, probe.backend]);

  function choiceAt(
    index: number,
    choices: Record<string, PlaylistChoice> = playlistChoices,
  ): PlaylistChoice {
    return normalizePlaylistRule(
      choices[playlistKey(index)] ?? defaultPlaylistChoice(),
    );
  }

  function updatePlaylistChoice(index: number, patch: Partial<PlaylistChoice>) {
    const key = playlistKey(index);
    setPlaylistChoices((prev) => ({
      ...prev,
      [key]: normalizePlaylistRule({ ...choiceAt(index, prev), ...patch }),
    }));
  }

  function setBulkType(type: PlaylistType) {
    setBulkTypeState(type);
    if (isAudioPlaylistType(type)) setBulkQuality("audio");
    else setBulkQuality((prev) => (prev === "audio" ? "1080" : prev));
  }

  function handleBulkQuality(quality: PlaylistQuality) {
    setBulkQuality(isAudioPlaylistType(bulkType) ? "audio" : quality);
  }

  const selectedPlaylistCount = useMemo(() => {
    if (probeData?.kind !== "playlist") return 0;
    return probeData.entries.filter((_, index) => choiceAt(index).selected)
      .length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probeData, playlistChoices]);

  function setAllPlaylistSelected(selected: boolean) {
    if (probeData?.kind !== "playlist") return;
    setPlaylistChoices((prev) => {
      const next = { ...prev };
      probeData.entries.forEach((_, index) => {
        const key = playlistKey(index);
        next[key] = { ...choiceAt(index, prev), selected };
      });
      return next;
    });
  }

  function applyBulkPlaylistRule() {
    if (probeData?.kind !== "playlist") return;
    setPlaylistChoices((prev) => {
      const next = { ...prev };
      probeData.entries.forEach((_, index) => {
        const current = choiceAt(index, prev);
        if (!current.selected) return;
        next[playlistKey(index)] = {
          ...current,
          mode: "rule",
          quality: isAudioPlaylistType(bulkType) ? "audio" : bulkQuality,
          type: bulkType,
        };
      });
      return next;
    });
  }

  function applyBulkPlaylistPreset() {
    if (probeData?.kind !== "playlist" || !bulkPresetId) return;
    setPlaylistChoices((prev) => {
      const next = { ...prev };
      probeData.entries.forEach((_, index) => {
        const current = choiceAt(index, prev);
        if (!current.selected) return;
        next[playlistKey(index)] = {
          ...current,
          mode: "preset",
          presetId: bulkPresetId,
        };
      });
      return next;
    });
  }

  function sanitizePathSegment(value: string, fallback: string): string {
    return (
      value
        .replace(/[\\/:*?"<>|]+/g, "-")
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .replace(/\.+$/g, "")
        .trim()
        .slice(0, 120) || fallback
    );
  }

  function playlistOutputTemplate(
    fallbackTemplate: string | null,
    index: number,
  ): string | null {
    if (probeData?.kind !== "playlist") return fallbackTemplate;
    const width = Math.max(2, String(probeData.entries.length).length);
    const indexText = String(index + 1).padStart(width, "0");
    const requestedTemplate = playlistFileTemplate.trim() || fallbackTemplate;
    const fileTemplate = (
      requestedTemplate ?? "%(title)s [%(id)s].%(ext)s"
    ).replaceAll("{index}", indexText);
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
      const preset =
        $presets.find((p) => p.id === choice.presetId) ?? $presets[0];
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
    if (
      choice.quality === "audio" ||
      choice.type === "mp3" ||
      choice.type === "m4a"
    ) {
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
      format: height
        ? `bestvideo${cap}+bestaudio/best${cap}/best`
        : "bestvideo+bestaudio/best",
      extraArgs: [],
      outputTemplate: "%(title)s [%(id)s].%(ext)s",
      presetId: null,
    };
  }

  const visibleFormats = useMemo(() => {
    const all = probeData?.formats ?? [];
    const eligible = all.filter((f) => {
      if (f.ext === "mhtml") return false;
      // Codec filtering only exists to drop storyboards and other junk rows
      // from long lists. Fallback sources and single-stream extractors report
      // no codecs at all, so never filter those away.
      return isNativeExtraction && all.length > 1
        ? hasVideo(f) || hasAudio(f)
        : true;
    });
    if (!isNativeExtraction) return eligible;
    // Audio is merged in at download time, so a video-only row and a
    // progressive row of the same quality/container/codec are the same
    // offer — collapse them to one.
    const byKey = new Map<string, ProbeFormat>();
    for (const f of eligible) {
      const key = hasVideo(f)
        ? `v|${resHeight(f.resolution)}|${f.ext}|${vcodecShort(f)}|${f.fps ?? ""}`
        : `a|${f.ext}|${acodecShort(f)}`;
      const current = byKey.get(key);
      if (!current || preferFormat(f, current)) byKey.set(key, f);
    }
    return [...byKey.values()];
  }, [probeData, isNativeExtraction]);

  // Heuristic: best ≤1080p mp4/H264, fallback to highest mp4, fallback to
  // highest video, fallback to the first row (audio-only or page sources).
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

  // The recommended format is preselected so probing → Download is one click.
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

  function preferredDownloadUrl(): string {
    const fallbackUrl = probeData?.originalUrl ?? probe.requestedUrl;
    return probe.backend === "ytdlp"
      ? fallbackUrl
      : (probe.sources[0]?.url ?? fallbackUrl);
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
          outputTemplate: playlistOutputTemplate(resolved.outputTemplate, index),
          outputDir: choice.outputDir || outputDir,
          presetId: resolved.presetId,
          extraArgs: resolved.extraArgs,
          collection: {
            sourceUrl: probeData.originalUrl,
            title: probeData.title,
            index: index + 1,
            total: probeData.entries.length,
          },
        },
      ];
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
          total: probeData.entries.length,
        },
      }));
    }
    return [
      {
        url: preferredDownloadUrl(),
        title: probeData.title,
        range: null,
        collection: null,
      },
    ];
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
          collection: t.collection,
        };
        await enqueueJob(spec);
      }
    });
  }

  /**
   * Some extractors report a downloadable video without any selectable
   * format rows. Let yt-dlp pick the stream itself rather than dead-ending
   * the user on a result with no Download button.
   */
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
        probe.backend === "ytdlp"
          ? preferredDownloadUrl()
          : (resolvedUrlForFormat(activeFormat) ?? preferredDownloadUrl());
      const requiredBytes = bestSize(
        selected ?? { filesize: null, filesizeApprox: null },
      );
      // Fetchlane never downloads silent video: a video-only format is
      // paired with the best matching audio and merged by yt-dlp.
      const needsAudio = selected && hasVideo(selected) && !hasAudio(selected);
      const formatString = needsAudio
        ? `${activeFormat}+bestaudio/${activeFormat}`
        : activeFormat;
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
          collection: t.collection,
        };
        await enqueueJob(spec, requiredBytes);
      }
    });
  }

  return (
    <div className="probe-view probe">
      <header className="result-head">
        {probeData?.thumbnail && (
          <img className="thumb" src={probeData.thumbnail} alt="" />
        )}
        <div className="result-title">
          <h2 dir="auto">{displayTitle}</h2>
          <p className="sub">
            {displaySubline ? <bdi>{displaySubline}</bdi> : null}
            {probeData?.kind === "playlist" ? (
              <>
                <span>Playlist</span>
                <span>{probeData.entries.length} items</span>
              </>
            ) : probeData?.duration != null ? (
              <span>{formatDuration(probeData.duration)}</span>
            ) : (
              <span>{probe.capability.kind}</span>
            )}
          </p>
          {sourceChips.length > 0 && (
            <div className="inline-chips" aria-label="Detected stream summary">
              {sourceChips.map((chip) => (
                <span key={chip}>{chip}</span>
              ))}
            </div>
          )}
        </div>
        <button className="ghost" onClick={onClear}>
          Cancel
        </button>
      </header>

      {(!canDownload || technicalWarnings.length > 0 || hasResolvedSources) && (
        <section className="capability" aria-label="Probe result">
          {/* "Ready to download" adds nothing — the format list below says it.
              Surface the status only when something needs the user's attention. */}
          {!canDownload && (
            <div className="status-row">
              <span
                className={`status-dot ${probe.capability.kind}`}
                aria-hidden="true"
              ></span>
              <div>
                <strong>{capabilityTitle()}</strong>
                <p>
                  {probe.capability.reason ??
                    "Fetchlane finished checking this URL."}
                </p>
              </div>
            </div>
          )}

          {(technicalWarnings.length > 0 || hasResolvedSources) && (
            <details
              className="technical"
              open={showTechnical}
              onToggle={(event) =>
                setShowTechnical(
                  (event.currentTarget as HTMLDetailsElement).open,
                )
              }
            >
              <summary>
                {isNativeExtraction ? "Technical details" : "How this was found"}
              </summary>
              {canDownload && resolvedSourceSummary && (
                <p className="technical-summary">
                  {resolvedSourceSummary} Resolved via {backendLabel()}.
                </p>
              )}
              {technicalWarnings.length > 0 && (
                <ul className="warnings">
                  {technicalWarnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
              {probe.sources.length > 0 && (
                <div className="sources">
                  {probe.sources.map((source, index) => (
                    <div className="source-row" key={`${source.url}-${index}`}>
                      <span className="source-kind">{source.kind}</span>
                      <span className="source-url">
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
        <section className="destination" aria-label="Download location">
          <div className="destination-main">
            <span className="destination-label">Save to</span>
            <DestinationPicker
              value={outputDir}
              onChange={setOutputDirOverride}
              ariaLabel="Folder for this download"
            />
            <span className="destination-path" title={outputDir}>
              {outputDir}
            </span>
          </div>
          <div className="destination-actions">
            {isCustomOutputDir && (
              <button
                type="button"
                className="mini"
                onClick={() => void setDefaultOutputDir(outputDir)}
              >
                Make default
              </button>
            )}
            <button
              type="button"
              className="mini"
              disabled={!outputDir}
              onClick={() => void api.openPath(outputDir)}
            >
              Open
            </button>
          </div>
        </section>
      )}

      {enqueueError && (
        <p className="enqueue-error" role="alert">{enqueueError}</p>
      )}

      {probeData?.kind === "playlist" && (
        <section className="playlist-manager">
          <div className="playlist-toolbar">
            <div>
              <h3>Playlist items</h3>
              <p>
                {selectedPlaylistCount} of {probeData.entries.length} selected
              </p>
            </div>
            <div className="playlist-actions">
              <button
                type="button"
                className="mini"
                onClick={() => setAllPlaylistSelected(true)}
              >
                Select all
              </button>
              <button
                type="button"
                className="mini"
                onClick={() => setAllPlaylistSelected(false)}
              >
                Clear
              </button>
            </div>
          </div>

          <div className="bulk-tools">
            <div className="bulk-group">
              <label>
                Quality
                <select
                  value={bulkQuality}
                  disabled={isAudioPlaylistType(bulkType)}
                  onChange={(event) =>
                    handleBulkQuality(
                      event.currentTarget.value as PlaylistQuality,
                    )
                  }
                >
                  {qualityOptionsForType(bulkType).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Type
                <select
                  value={bulkType}
                  onChange={(event) =>
                    setBulkType(event.currentTarget.value as PlaylistType)
                  }
                >
                  {PLAYLIST_TYPES.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="mini solid"
                onClick={applyBulkPlaylistRule}
              >
                Apply to selected
              </button>
            </div>
            <div className="bulk-group">
              <label>
                Preset
                <select
                  value={bulkPresetId}
                  onChange={(event) =>
                    setBulkPresetId(event.currentTarget.value)
                  }
                >
                  <option value="">Choose preset</option>
                  {$presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="mini solid"
                onClick={applyBulkPlaylistPreset}
                disabled={!bulkPresetId}
              >
                Apply preset
              </button>
            </div>
          </div>

          <div className="playlist-naming">
            <label className="playlist-output-option">
              <input
                type="checkbox"
                checked={playlistSubfolder}
                onChange={(event) =>
                  setPlaylistSubfolder(event.currentTarget.checked)
                }
              />
              <span>
                <strong>Save in a playlist subfolder</strong>
                <small>Keep this collection together inside the output directory.</small>
              </span>
            </label>
            <div className="playlist-naming-fields">
              {playlistSubfolder && (
                <label>
                  Folder name
                  <input
                    dir="auto"
                    value={playlistFolderName}
                    onChange={(event) =>
                      setPlaylistFolderName(event.currentTarget.value)
                    }
                    placeholder="Playlist title"
                  />
                </label>
              )}
              <label>
                File template
                <input
                  value={playlistFileTemplate}
                  onChange={(event) =>
                    setPlaylistFileTemplate(event.currentTarget.value)
                  }
                  placeholder="{index} - %(title)s [%(id)s].%(ext)s"
                />
              </label>
            </div>
            <p className="playlist-naming-preview">
              Preview: <code>{playlistOutputTemplate(null, 0)}</code>
            </p>
          </div>

          <div className="playlist-list" aria-label="Playlist items">
            {probeData.entries.map((entry, index) => {
              const choice = choiceAt(index);
              return (
                <article
                  className={`playlist-item${choice.selected ? "" : " disabled"}`}
                  key={entry.url + index}
                >
                  <label className="playlist-check">
                    <input
                      type="checkbox"
                      checked={choice.selected}
                      onChange={(event) =>
                        updatePlaylistChoice(index, {
                          selected: event.currentTarget.checked,
                        })
                      }
                    />
                    <span>{index + 1}</span>
                  </label>
                  {entry.thumbnail && (
                    <img
                      className="playlist-thumb"
                      src={entry.thumbnail}
                      alt=""
                    />
                  )}
                  <div className="playlist-main">
                    <div className="playlist-title" dir="auto">
                      {entry.title ?? summarizeUrl(entry.url)}
                    </div>
                    <div className="playlist-meta">
                      {entry.duration != null && (
                        <span>{formatDuration(entry.duration)}</span>
                      )}
                      {entry.uploader && <span>{entry.uploader}</span>}
                    </div>
                    <div className="playlist-controls">
                      <select
                        value={choice.mode}
                        onChange={(event) =>
                          updatePlaylistChoice(index, {
                            mode: event.currentTarget.value as PlaylistMode,
                          })
                        }
                      >
                        <option value="rule">Quality/type</option>
                        <option value="preset">Preset</option>
                        <option value="custom">Custom format</option>
                      </select>

                      {choice.mode === "rule" ? (
                        <>
                          <select
                            value={choice.quality}
                            disabled={isAudioPlaylistType(choice.type)}
                            onChange={(event) =>
                              updatePlaylistChoice(index, {
                                quality: event.currentTarget
                                  .value as PlaylistQuality,
                              })
                            }
                          >
                            {qualityOptionsForType(choice.type).map(
                              (option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ),
                            )}
                          </select>
                          <select
                            value={choice.type}
                            onChange={(event) =>
                              updatePlaylistChoice(index, {
                                type: event.currentTarget
                                  .value as PlaylistType,
                              })
                            }
                          >
                            {PLAYLIST_TYPES.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </>
                      ) : choice.mode === "preset" ? (
                        <select
                          value={choice.presetId}
                          onChange={(event) =>
                            updatePlaylistChoice(index, {
                              presetId: event.currentTarget.value,
                            })
                          }
                        >
                          <option value="">Default preset</option>
                          {$presets.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          className="custom-format"
                          value={choice.customFormat}
                          placeholder="yt-dlp format, e.g. bv*[height<=720]+ba/b"
                          onInput={(event) =>
                            updatePlaylistChoice(index, {
                              customFormat: event.currentTarget.value,
                            })
                          }
                        />
                      )}

                      <DestinationPicker
                        className="playlist-destination"
                        value={choice.outputDir}
                        onChange={(dir) =>
                          updatePlaylistChoice(index, {
                            outputDir: dir === outputDir ? "" : dir,
                          })
                        }
                        inheritLabel={`Folder: ${folderLabel(outputDir)}`}
                        inheritDir={outputDir}
                        ariaLabel={`Download folder for item ${index + 1}`}
                      />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="playlist-footer">
            <span>{selectedPlaylistCount} selected</span>
            <button
              className="primary playlist-download"
              onClick={enqueueSelectedPlaylist}
              disabled={selectedPlaylistCount === 0 || queueing}
            >
              {queueing ? "Checking output…" : "Queue selected videos"}
            </button>
          </div>
        </section>
      )}

      {probeData?.kind === "video" &&
        visibleFormats.length > 0 &&
        canDownload && (
          <section className="formats">
            <div className="formats-header">
              <h3>Choose a format</h3>
              <div
                className="filter-chips"
                role="radiogroup"
                aria-label="Filter formats"
              >
                {FORMAT_FILTERS.map((f) => (
                  <button
                    className={`filter-chip${formatFilter === f.key ? " active" : ""}`}
                    key={f.key}
                    role="radio"
                    aria-checked={formatFilter === f.key}
                    onClick={() => setFormatFilter(f.key)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div
              className="format-list"
              role="radiogroup"
              aria-label="Download format"
            >
              <div className="format header">
                <span></span>
                <button
                  className={`sort-btn${sortCol === "resolution" ? " active" : ""}`}
                  onClick={() => toggleSort("resolution")}
                >
                  Quality
                  <span className="sort-arrow">
                    {sortCol === "resolution" ? (sortAsc ? "↑" : "↓") : "↕"}
                  </span>
                </button>
                <span>Format</span>
                <button
                  className={`sort-btn align-right${sortCol === "size" ? " active" : ""}`}
                  onClick={() => toggleSort("size")}
                >
                  Size
                  <span className="sort-arrow">
                    {sortCol === "size" ? (sortAsc ? "↑" : "↓") : "↕"}
                  </span>
                </button>
              </div>

              {!sortedFormats.length && (
                <div className="empty">
                  No formats match the current filter.
                </div>
              )}

              {sortedFormats.slice(0, 30).map((f) => {
                const t = typeLabel(f);
                const dim = dimensions(f);
                const isSel = activeFormat === f.formatId;
                const detail = [
                  f.vcodec && f.vcodec !== "none" && `video ${f.vcodec}`,
                  f.acodec && f.acodec !== "none" && `audio ${f.acodec}`,
                  f.fps && `${f.fps} fps`,
                  f.note,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <label
                    className={`format row${isSel ? " selected" : ""}`}
                    key={f.formatId}
                    title={detail || undefined}
                  >
                    <input
                      type="radio"
                      name="fmt"
                      value={f.formatId}
                      checked={isSel}
                      onChange={() => setSelectedFormat(f.formatId)}
                    />
                    <span className="quality">
                      <span className="quality-label">{qualityLabel(f)}</span>
                      {dim && <span className="quality-dim">{dim}</span>}
                    </span>
                    <span className="type">
                      <span className="type-container">{t.container}</span>
                      {t.codecs && (
                        <span className="type-codecs">• {t.codecs}</span>
                      )}
                      {f.formatId === recommendedId && (
                        <span className="badge badge-recommended">
                          Recommended
                        </span>
                      )}
                    </span>
                    <span className="size">{formatBytes(bestSize(f))}</span>
                  </label>
                );
              })}
            </div>

            <div className="format-footer">
              <span className="format-choice">
                {(() => {
                  const chosen = sortedFormats.find(
                    (f) => f.formatId === activeFormat,
                  );
                  if (!chosen) return "Select a format to download";
                  const t = typeLabel(chosen);
                  const isAudio = !hasVideo(chosen) && hasAudio(chosen);
                  return `${qualityLabel(chosen)} ${t.container}${
                    !isAudio && isNativeExtraction ? " with audio" : ""
                  }`;
                })()}
              </span>
              <button
                className="primary"
                onClick={enqueueWithFormat}
                disabled={!activeFormat || queueing}
              >
                {queueing ? "Checking output…" : "Download"}
              </button>
            </div>
          </section>
        )}

      {probeData?.kind === "video" &&
        visibleFormats.length === 0 &&
        canDownload && (
          <section className="formats">
            <div className="formats-header">
              <h3>Single stream</h3>
            </div>
            <div className="format-footer">
              <span className="format-choice">
                This site offers one stream — yt-dlp picks the best available.
              </span>
              <button
                className="primary"
                onClick={enqueueDefaultFormat}
                disabled={queueing}
              >
                {queueing ? "Checking output…" : "Download"}
              </button>
            </div>
          </section>
        )}
    </div>
  );
}
