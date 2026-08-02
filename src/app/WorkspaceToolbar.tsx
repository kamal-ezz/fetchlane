import type { ButtonHTMLAttributes } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import type { JobCounts, HistoryFilter, QueueFilter } from "@/app/job-workspace-model";

const ACTION_BUTTON =
  "min-h-[34px] cursor-pointer rounded-lg border border-transparent bg-transparent px-[0.65rem] py-[0.35rem] text-[0.85rem] text-muted hover:bg-hover hover:text-inherit";

function FilterButton({
  active,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active: boolean }) {
  return (
    <Button
      variant="ghost"
      className={cn(
        "cursor-pointer rounded-lg px-[0.65rem] py-[0.35rem] text-[0.9rem] text-muted",
        active && "bg-accent/12 text-accent",
        className,
      )}
      aria-pressed={active}
      {...props}
    />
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
  const filters: Array<{ key: QueueFilter; label: string; count: number }> = [
    { key: "all", label: "All", count: counts.active },
    { key: "running", label: "Running", count: counts.running },
    { key: "queued", label: "Queued", count: counts.queued },
    { key: "paused", label: "Paused", count: counts.paused },
  ];

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-1">
        {filters.map((option) => (
          <FilterButton
            key={option.key}
            active={filter === option.key}
            onClick={() => onFilterChange(option.key)}
          >
            {option.label} ({option.count})
          </FilterButton>
        ))}
      </div>
      <div className="flex flex-[1_1_220px] flex-wrap items-center justify-end gap-[0.35rem]">
        {counts.pausable > 0 && (
          <Button variant="ghost" className={ACTION_BUTTON} onClick={onPauseAll}>
            Pause all
          </Button>
        )}
        {counts.paused > 0 && (
          <Button
            variant="ghost"
            className={ACTION_BUTTON}
            onClick={onResumePaused}
          >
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
  const filters: Array<{ key: HistoryFilter; label: string; count: number }> = [
    { key: "all", label: "All", count: counts.done },
    { key: "completed", label: "Completed", count: counts.completed },
    { key: "failed", label: "Failed", count: counts.failed },
    { key: "cancelled", label: "Cancelled", count: counts.cancelled },
  ];

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-1">
        {filters.map((option) => (
          <FilterButton
            key={option.key}
            active={filter === option.key}
            onClick={() => onFilterChange(option.key)}
          >
            {option.label} ({option.count})
          </FilterButton>
        ))}
      </div>
      <div className="flex flex-[1_1_220px] flex-wrap items-center justify-end gap-[0.35rem]">
        {counts.done > 0 && (
          <Button
            variant="ghost"
            className={cn(ACTION_BUTTON, "hover:text-danger")}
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
  const label = isHistory ? "Search download history" : "Search active downloads";

  return (
    <div className="my-3 grid min-h-10 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[0.55rem] rounded-lg border border-border bg-input px-[0.7rem] text-muted focus-within:border-accent">
      <span aria-hidden="true">⌕</span>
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
          className="cursor-pointer border-0 bg-transparent text-[0.78rem] text-muted hover:text-accent"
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
