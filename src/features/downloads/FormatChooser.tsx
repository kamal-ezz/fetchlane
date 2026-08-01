import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  bestSize,
  dimensions,
  hasAudio,
  hasVideo,
  qualityLabel,
  typeLabel,
} from "@/features/downloads/probe-format";
import { formatBytes } from "@/lib/format";
import type { ProbeFormat } from "@/lib/types";
import { cn } from "@/lib/cn";

export type FormatFilter = "all" | "mp4" | "webm" | "audio";
export type FormatSort = "default" | "resolution" | "size";

interface Props {
  formats: ProbeFormat[];
  activeFormat: string;
  recommendedId: string | null;
  filter: FormatFilter;
  sort: FormatSort;
  ascending: boolean;
  nativeExtraction: boolean;
  busy: boolean;
  onFilterChange: (filter: FormatFilter) => void;
  onSortChange: (sort: Exclude<FormatSort, "default">) => void;
  onSelect: (formatId: string) => void;
  onDownload: () => void;
}

const FILTERS: Array<{ key: FormatFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "mp4", label: "MP4" },
  { key: "webm", label: "WEBM" },
  { key: "audio", label: "Audio" },
];

export default function FormatChooser({
  formats,
  activeFormat,
  recommendedId,
  filter,
  sort,
  ascending,
  nativeExtraction,
  busy,
  onFilterChange,
  onSortChange,
  onSelect,
  onDownload,
}: Props) {
  const chosen = formats.find((format) => format.formatId === activeFormat);
  return (
    <section className="mt-4">
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <h3 className="mt-4 mb-2 text-[0.85rem] tracking-[0.05em] text-muted uppercase">
          Choose a format
        </h3>
        <div
          className="flex flex-wrap items-center gap-[0.35rem]"
          role="radiogroup"
          aria-label="Filter formats"
        >
          {FILTERS.map((option) => (
            <Button variant="ghost"
              key={option.key}
              className={cn(
                "cursor-pointer rounded-full border border-border bg-transparent px-[0.7rem] py-[0.3rem] text-[0.78rem] text-muted hover:border-accent hover:text-inherit",
                filter === option.key &&
                  "!border-accent !bg-accent/18 font-semibold !text-accent",
              )}
              role="radio"
              aria-checked={filter === option.key}
              onClick={() => onFilterChange(option.key)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      </div>

      <div
        className="mt-2 mb-3 flex max-h-[380px] flex-col overflow-y-auto rounded-[10px] border border-border bg-input [scrollbar-gutter:stable] max-sm:max-h-[60vh] max-sm:gap-2 max-sm:border-none max-sm:bg-transparent"
        role="radiogroup"
        aria-label="Download format"
      >
        <FormatHeader
          sort={sort}
          ascending={ascending}
          onSortChange={onSortChange}
        />
        {!formats.length && (
          <div className="p-6 text-center text-[0.85rem] text-muted">
            No formats match the current filter.
          </div>
        )}
        {formats.slice(0, 30).map((format) => (
          <FormatOption
            key={format.formatId}
            format={format}
            selected={activeFormat === format.formatId}
            recommended={recommendedId === format.formatId}
            onSelect={onSelect}
          />
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 max-sm:flex-col max-sm:items-stretch">
        <span className="truncate text-[0.84rem] text-muted">
          {chosen
            ? selectedFormatSummary(chosen, nativeExtraction)
            : "Select a format to download"}
        </span>
        <Button variant="ghost"
          className="cursor-pointer rounded-lg bg-accent px-[1.2rem] py-[0.6rem] font-semibold text-accent-contrast disabled:cursor-not-allowed disabled:opacity-50"
          onClick={onDownload}
          disabled={!activeFormat || busy}
        >
          {busy ? "Checking output…" : "Download"}
        </Button>
      </div>
    </section>
  );
}

function FormatHeader({
  sort,
  ascending,
  onSortChange,
}: Pick<Props, "sort" | "ascending" | "onSortChange">) {
  return (
    <div className="sticky top-0 z-1 grid grid-cols-[1.25rem_5.5rem_minmax(0,1fr)_auto] items-center gap-[0.85rem] border-b border-border border-l-3 border-l-transparent bg-panel px-[0.85rem] py-[0.6rem] text-[0.7rem] tracking-[0.05em] text-muted uppercase max-sm:hidden">
      <span />
      <SortButton
        label="Quality"
        active={sort === "resolution"}
        ascending={ascending}
        onClick={() => onSortChange("resolution")}
      />
      <span>Format</span>
      <SortButton
        label="Size"
        active={sort === "size"}
        ascending={ascending}
        right
        onClick={() => onSortChange("size")}
      />
    </div>
  );
}

function SortButton({
  label,
  active,
  ascending,
  right = false,
  onClick,
}: {
  label: string;
  active: boolean;
  ascending: boolean;
  right?: boolean;
  onClick: () => void;
}) {
  return (
    <Button variant="ghost"
      className={cn(
        "inline-flex cursor-pointer items-center gap-[0.3em] border-none bg-transparent p-0 text-left text-inherit hover:text-accent",
        right && "justify-end text-right",
        active && "text-accent",
      )}
      onClick={onClick}
    >
      {label}
      <span className="text-[0.85em] opacity-70">
        {active ? (ascending ? "↑" : "↓") : "↕"}
      </span>
    </Button>
  );
}

function FormatOption({
  format,
  selected,
  recommended,
  onSelect,
}: {
  format: ProbeFormat;
  selected: boolean;
  recommended: boolean;
  onSelect: (formatId: string) => void;
}) {
  const type = typeLabel(format);
  const size = dimensions(format);
  const detail = [
    format.vcodec && format.vcodec !== "none" && `video ${format.vcodec}`,
    format.acodec && format.acodec !== "none" && `audio ${format.acodec}`,
    format.fps && `${format.fps} fps`,
    format.note,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Label
      className={cn(
        "grid cursor-pointer grid-cols-[1.25rem_5.5rem_minmax(0,1fr)_auto] items-center gap-[0.85rem] border-b border-border border-l-3 border-l-transparent px-[0.85rem] py-[0.65rem] text-[0.85rem] last:border-b-0 hover:bg-hover max-sm:grid-cols-[1.25rem_1fr_auto] max-sm:rounded-[10px] max-sm:border max-sm:border-l-3 max-sm:bg-input max-sm:px-[0.85rem] max-sm:py-3 max-sm:[grid-template-areas:'radio_quality_size''radio_type_type']",
        selected && "!border-l-accent !bg-accent/16",
      )}
      title={detail || undefined}
    >
      <input
        className="size-4 accent-accent"
        type="radio"
        name="fmt"
        value={format.formatId}
        checked={selected}
        onChange={() => onSelect(format.formatId)}
      />
      <span className="flex flex-col leading-[1.15] max-sm:[grid-area:quality]">
        <span className="text-base font-bold">{qualityLabel(format)}</span>
        {size && <span className="text-[0.7rem] text-muted">{size}</span>}
      </span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-[0.35rem] max-sm:[grid-area:type]">
        <span className="text-[0.8rem] font-semibold">{type.container}</span>
        {type.codecs && (
          <span className="truncate text-[0.78rem] text-muted">• {type.codecs}</span>
        )}
        {recommended && (
          <Badge
            variant="outline"
            className="border-accent/55 bg-accent/10 px-[0.45rem] py-[0.12rem] text-[0.66rem] font-[650] text-accent"
          >
            Recommended
          </Badge>
        )}
      </span>
      <span className="text-right text-[0.85rem] tabular-nums whitespace-nowrap text-muted max-sm:[grid-area:size]">
        {formatBytes(bestSize(format))}
      </span>
    </Label>
  );
}

function selectedFormatSummary(format: ProbeFormat, nativeExtraction: boolean) {
  const type = typeLabel(format);
  const audioOnly = !hasVideo(format) && hasAudio(format);
  return `${qualityLabel(format)} ${type.container}${!audioOnly && nativeExtraction ? " with audio" : ""}`;
}
