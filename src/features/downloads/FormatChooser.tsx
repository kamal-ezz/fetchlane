import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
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
  busy: boolean;
  onFilterChange: (filter: FormatFilter) => void;
  onSortChange: (sort: Exclude<FormatSort, "default">) => void;
  onSelect: (formatId: string) => void;
  onDownload: () => void;
  onBack: () => void;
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
  busy,
  onFilterChange,
  onSortChange,
  onSelect,
  onDownload,
  onBack,
}: Props) {
  const chosen = formats.find((format) => format.formatId === activeFormat);
  return (
    <section className="mt-4">
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-body font-medium">Choose a format</h3>
          <Button
            variant="ghost"
            size="sm"
            className="text-muted"
            onClick={onBack}
          >
            Back to quality
          </Button>
        </div>
        <ToggleGroup
          aria-label="Filter formats"
          className="gap-[0.35rem]"
          value={[filter]}
          onValueChange={(next) => {
            const [selected] = next;
            if (selected) onFilterChange(selected);
          }}
        >
          {FILTERS.map((option) => (
            <ToggleGroupItem key={option.key} value={option.key}>
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      <div className="mt-3 mb-4 flex max-h-[380px] flex-col overflow-y-auto border-y border-border [scrollbar-gutter:stable] max-sm:max-h-[60vh]">
        <FormatHeader
          sort={sort}
          ascending={ascending}
          onSortChange={onSortChange}
        />
        {!formats.length && (
          <div className="p-6 text-center text-compact text-muted">
            No formats match the current filter.
          </div>
        )}
        <RadioGroup
          aria-label="Download format"
          className="gap-0"
          value={activeFormat}
          onValueChange={(value) => onSelect(String(value))}
        >
          {formats.slice(0, 30).map((format) => (
            <FormatOption
              key={format.formatId}
              format={format}
              selected={activeFormat === format.formatId}
              recommended={recommendedId === format.formatId}
            />
          ))}
        </RadioGroup>
      </div>

      <div className="flex items-center justify-between gap-3 max-sm:flex-col max-sm:items-stretch">
        <span className="truncate text-compact text-muted">
          {chosen
            ? selectedFormatSummary(chosen)
            : "Select a format to download"}
        </span>
        <Button
          size="cta"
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
    <div className="sticky top-0 z-1 grid grid-cols-[1.25rem_5.5rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-border bg-bg px-3 py-2 text-mini text-muted max-sm:hidden">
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
    <Button
      variant="ghost"
      className={cn(
        "h-auto gap-[0.3em] p-0 text-left text-inherit hover:bg-transparent hover:text-accent",
        right && "justify-end text-right",
        active && "text-accent",
      )}
      onClick={onClick}
    >
      {label}
      <span className="text-compact opacity-70">
        {active ? (ascending ? "↑" : "↓") : "↕"}
      </span>
    </Button>
  );
}

function FormatOption({
  format,
  selected,
  recommended,
}: {
  format: ProbeFormat;
  selected: boolean;
  recommended: boolean;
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
        "grid cursor-pointer grid-cols-[1.25rem_5.5rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-border px-3 py-3 text-compact last:border-b-0 hover:bg-hover max-sm:grid-cols-[1.25rem_1fr_auto] max-sm:[grid-template-areas:'radio_quality_size''radio_type_type']",
        selected && "bg-hover",
      )}
      title={detail || undefined}
    >
      <RadioGroupItem value={format.formatId} />
      <span className="flex flex-col leading-[1.15] max-sm:[grid-area:quality]">
        <span className="text-body font-medium">{qualityLabel(format)}</span>
        {size && <span className="text-micro text-muted">{size}</span>}
      </span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-[0.35rem] max-sm:[grid-area:type]">
        <span className="text-compact font-semibold">{type.container}</span>
        {type.codecs && (
          <span className="truncate text-compact text-muted">
            • {type.codecs}
          </span>
        )}
        {recommended && (
          <Badge
            variant="secondary"
            className="px-1.5 py-0 text-micro font-normal"
          >
            Recommended
          </Badge>
        )}
      </span>
      <span className="text-right text-compact tabular-nums whitespace-nowrap text-muted max-sm:[grid-area:size]">
        {format.filesize === null && format.filesizeApprox !== null ? "~" : ""}
        {formatBytes(bestSize(format))}
      </span>
    </Label>
  );
}

function selectedFormatSummary(format: ProbeFormat) {
  const type = typeLabel(format);
  const audioOnly = !hasVideo(format) && hasAudio(format);
  return `${qualityLabel(format)} ${type.container}${audioOnly ? "" : " with audio"}`;
}
