import { memo, useId } from "react";
import { ChevronDown } from "lucide-react";
import type { ProbeEntry } from "@/lib/types";
import { folderLabel, formatDuration } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SafeRemoteImage } from "@/components/SafeRemoteImage";
import DestinationPicker from "@/features/downloads/DestinationPicker";
import DownloadQualityFields from "./DownloadQualityFields";
import PlaylistSelect from "@/features/downloads/PlaylistSelect";
import { summarizeUrl } from "@/features/downloads/probe-format";
import {
  DOWNLOAD_TYPES,
  qualityOptionsForType,
  type PlaylistChoice,
  type PlaylistMode,
} from "@/features/downloads/playlist-options";

interface Props {
  entry: ProbeEntry;
  index: number;
  choice: PlaylistChoice;
  outputDir: string;
  expanded: boolean;
  // Both take the item's index, so one stable callback serves every item.
  onToggle: (index: number) => void;
  onChange: (index: number, patch: Partial<PlaylistChoice>) => void;
}

// Memoized: a playlist page holds up to 50 items, and an edit to one must
// not re-render the rest.
export default memo(function PlaylistItem({
  entry,
  index,
  choice,
  outputDir,
  expanded,
  onToggle,
  onChange: onChangeAt,
}: Props) {
  const optionsId = useId();
  const onChange = (patch: Partial<PlaylistChoice>) => onChangeAt(index, patch);
  const itemNumber = index + 1;
  const title = entry.title?.trim() || summarizeUrl(entry.url);
  const qualityLabel = qualityOptionsForType(choice.type).find(
    (option) => option.value === choice.quality,
  )?.label;
  const typeLabel = DOWNLOAD_TYPES.find(
    (option) => option.value === choice.type,
  )?.label;
  const formatSummary =
    choice.mode === "custom" && choice.customFormat.trim()
      ? `Custom: ${choice.customFormat.trim()}`
      : `${qualityLabel} / ${typeLabel}`;

  return (
    <article className="border-b border-border last:border-b-0">
      <div
        className={cn(
          "flex min-w-0 items-center gap-3 px-3 py-2 max-sm:gap-2",
          expanded && "bg-panel/60",
        )}
      >
        <Label className="flex min-h-11 max-sm:min-h-13 max-sm:min-w-13 shrink-0 cursor-pointer items-center gap-2 text-mini tabular-nums text-muted">
          <Checkbox
            checked={choice.selected}
            aria-label={`Select item ${itemNumber}`}
            onCheckedChange={(selected) => onChange({ selected })}
          />
          <span aria-hidden="true">{itemNumber}</span>
        </Label>
        {entry.thumbnail && (
          <SafeRemoteImage
            className="h-12 w-20 shrink-0 rounded-md border border-border object-cover max-sm:hidden"
            src={entry.thumbnail}
            alt=""
          />
        )}
        <div className="min-w-0 flex-1">
          <div
            className={cn(
              "text-compact font-semibold",
              expanded ? "break-words" : "truncate",
              !choice.selected && "text-muted",
            )}
            title={title}
            dir="auto"
          >
            {title}
          </div>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-mini text-muted">
            {entry.duration != null && (
              <span className="tabular-nums">
                {formatDuration(entry.duration)}
              </span>
            )}
            {entry.uploader && (
              <bdi className="min-w-0 truncate" title={entry.uploader}>
                {entry.uploader}
              </bdi>
            )}
            <span
              className="min-w-0 truncate text-accent"
              title={formatSummary}
            >
              {formatSummary}
            </span>
            {choice.outputDir && (
              <span className="min-w-0 truncate" title={choice.outputDir}>
                Folder: {folderLabel(choice.outputDir)}
              </span>
            )}
          </div>
        </div>
        <Button
          variant="subtle"
          size="toolbar"
          className="min-h-11 max-sm:min-h-13 gap-1"
          aria-label={`Options for item ${itemNumber}`}
          aria-expanded={expanded}
          aria-controls={expanded ? optionsId : undefined}
          onClick={() => onToggle(index)}
        >
          Options
          <ChevronDown
            className={cn("size-4", expanded && "rotate-180")}
            aria-hidden="true"
          />
        </Button>
      </div>
      {expanded && (
        <div
          id={optionsId}
          className="grid grid-cols-3 gap-3 border-t border-border bg-panel/60 p-3 max-sm:grid-cols-2"
          role="group"
          aria-label={`Options for item ${itemNumber}`}
        >
          <Label className="grid min-w-0 content-start gap-1.5 text-mini text-muted max-sm:col-span-2">
            Mode
            <PlaylistSelect
              label={`Mode for item ${itemNumber}`}
              value={choice.mode}
              options={[
                { value: "rule", label: "Quality/type" },
                { value: "custom", label: "Custom format" },
              ]}
              onValueChange={(mode: PlaylistMode) => onChange({ mode })}
            />
          </Label>
          {choice.mode === "custom" ? (
            <Label className="col-span-2 grid min-w-0 gap-1.5 text-mini text-muted">
              Custom format
              <Input
                className="h-11 max-sm:h-13 min-w-0 font-mono"
                aria-label={`Custom format for item ${itemNumber}`}
                value={choice.customFormat}
                placeholder="e.g. bv*[height<=720]+ba/b"
                onChange={(event) =>
                  onChange({ customFormat: event.currentTarget.value })
                }
              />
            </Label>
          ) : (
            <DownloadQualityFields
              value={choice}
              onChange={onChange}
              labelSuffix={`for item ${itemNumber}`}
            />
          )}
          <div className="col-span-full grid min-w-0 gap-1.5">
            <span className="text-mini text-muted">Download folder</span>
            <DestinationPicker
              value={choice.outputDir}
              onChange={(dir) =>
                onChange({ outputDir: dir === outputDir ? "" : dir })
              }
              inheritLabel={`Folder: ${folderLabel(outputDir)}`}
              inheritDir={outputDir}
              triggerClassName="h-11 max-sm:h-13"
              ariaLabel={`Download folder for item ${itemNumber}`}
            />
          </div>
        </div>
      )}
    </article>
  );
});
