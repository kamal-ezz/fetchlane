import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Search } from "lucide-react";
import type {
  JobCounts,
  HistoryFilter,
  QueueFilter,
} from "@/app/job-workspace-model";

function FilterGroup<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value;
  options: ReadonlyArray<{ key: Value; label: string; count: number }>;
  onChange: (value: Value) => void;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      value={[value]}
      onValueChange={(next) => {
        const [selected] = next;
        if (selected) onChange(selected);
      }}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.key}
          value={option.key}
          className="text-body"
        >
          {option.label} ({option.count})
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function QueueToolbar({
  filter,
  counts,
  onFilterChange,
  onPauseAll,
  onResumePaused,
}: {
  filter: QueueFilter;
  counts: JobCounts;
  onFilterChange: (filter: QueueFilter) => void;
  onPauseAll: () => void;
  onResumePaused: () => void;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <FilterGroup
        label="Filter downloads"
        value={filter}
        onChange={onFilterChange}
        options={[
          { key: "all", label: "All", count: counts.active },
          { key: "running", label: "Running", count: counts.running },
          { key: "queued", label: "Queued", count: counts.queued },
          { key: "paused", label: "Paused", count: counts.paused },
        ]}
      />
      <div className="flex flex-[1_1_220px] flex-wrap items-center justify-end gap-[0.35rem]">
        {counts.pausable > 0 && (
          <Button variant="subtle" size="toolbar" onClick={onPauseAll}>
            Pause all
          </Button>
        )}
        {counts.paused > 0 && (
          <Button variant="subtle" size="toolbar" onClick={onResumePaused}>
            Resume paused
          </Button>
        )}
      </div>
    </div>
  );
}

export function HistoryToolbar({
  filter,
  counts,
  onFilterChange,
  onClearHistory,
}: {
  filter: HistoryFilter;
  counts: JobCounts;
  onFilterChange: (filter: HistoryFilter) => void;
  onClearHistory: () => void;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <FilterGroup
        label="Filter history"
        value={filter}
        onChange={onFilterChange}
        options={[
          { key: "all", label: "All", count: counts.done },
          { key: "completed", label: "Completed", count: counts.completed },
          { key: "failed", label: "Failed", count: counts.failed },
          { key: "cancelled", label: "Cancelled", count: counts.cancelled },
        ]}
      />
      <div className="flex flex-[1_1_220px] flex-wrap items-center justify-end gap-[0.35rem]">
        {counts.done > 0 && (
          <Button
            variant="subtle"
            size="toolbar"
            className="hover:text-danger"
            onClick={onClearHistory}
          >
            Clear history
          </Button>
        )}
      </div>
    </div>
  );
}

export function WorkspaceSearch({
  value,
  isHistory,
  onChange,
}: {
  value: string;
  isHistory: boolean;
  onChange: (value: string) => void;
}) {
  const label = isHistory
    ? "Search download history"
    : "Search active downloads";

  return (
    <div className="my-3 grid min-h-10 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[0.55rem] rounded-lg border border-border bg-input px-[0.7rem] text-muted focus-within:border-accent">
      <Search size={16} strokeWidth={1.8} aria-hidden="true" />
      <Input
        className="min-w-0 border-0 bg-transparent text-text outline-0"
        type="search"
        dir="auto"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        placeholder={label}
        aria-label={isHistory ? label : "Search download queue"}
      />
      {value && (
        <Button
          variant="ghost"
          size="sm"
          className="text-muted hover:bg-transparent hover:text-accent"
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
        >
          Clear
        </Button>
      )}
    </div>
  );
}
