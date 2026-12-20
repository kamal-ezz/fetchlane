import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Search } from "lucide-react";
import type { JobCounts, JobFilter } from "@/app/job-workspace-model";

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

export function WorkspaceToolbar({
  filter,
  counts,
  onFilterChange,
  onPauseAll,
  onResumePaused,
  onClearHistory,
}: {
  filter: JobFilter;
  counts: JobCounts;
  onFilterChange: (filter: JobFilter) => void;
  onPauseAll: () => void;
  onResumePaused: () => void;
  onClearHistory: () => void;
}) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <FilterGroup
        label="Filter downloads"
        value={filter}
        onChange={onFilterChange}
        options={[
          { key: "all", label: "All", count: counts.active + counts.done },
          { key: "active", label: "Active", count: counts.active },
          { key: "finished", label: "Finished", count: counts.done },
        ]}
      />
      <div className="flex flex-wrap items-center justify-end gap-[0.35rem]">
        {counts.pausable > 0 && (
          <Button
            variant="subtle"
            size="toolbar"
            title="Pause all (Ctrl/⌘ + Shift + P)"
            aria-keyshortcuts="Control+Shift+P Meta+Shift+P"
            onClick={onPauseAll}
          >
            Pause all
          </Button>
        )}
        {counts.paused > 0 && (
          <Button variant="subtle" size="toolbar" onClick={onResumePaused}>
            Resume paused
          </Button>
        )}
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
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="my-3 grid min-h-11 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-md border border-control-border bg-input px-3 text-muted focus-within:border-accent focus-within:ring-2 focus-within:ring-focus-ring">
      <Search size={16} strokeWidth={1.8} aria-hidden="true" />
      <Input
        className="min-w-0 border-0 bg-transparent px-0 text-text focus-visible:outline-none focus-visible:ring-0"
        type="search"
        id="download-search"
        title="Search downloads (Ctrl/⌘ + F)"
        aria-keyshortcuts="Control+F Meta+F"
        dir="auto"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        placeholder="Search downloads"
        aria-label="Search downloads"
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
