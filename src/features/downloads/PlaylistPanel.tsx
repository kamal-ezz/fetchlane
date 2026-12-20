import { useCallback, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { JobSpec, ProbeResult } from "@/lib/types";
import { cn } from "@/lib/cn";
import PlaylistItem from "@/features/downloads/PlaylistItem";
import DownloadQualityFields from "./DownloadQualityFields";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useStore } from "zustand";
import { rememberDownloadQuality, settings } from "@/stores/settings";
import {
  playlistOutputTemplate,
  resolvePlaylistRule,
} from "@/features/downloads/playlist-options";
import { estimatePlaylist, PlaylistStorage } from "./StorageEstimate";
import { usePlaylistChoices } from "@/features/downloads/use-playlist-choices";

const PLAYLIST_PAGE_SIZE = 50;

interface Props {
  playlist: ProbeResult;
  outputDir: string;
  busy: boolean;
  onQueue: (specs: JobSpec[]) => void;
}

export default function PlaylistPanel({
  playlist,
  outputDir,
  busy,
  onQueue,
}: Props) {
  const remembered = useStore(settings, (state) => state.downloadQuality);
  const choices = usePlaylistChoices(playlist.entries.length, remembered);
  const [bulkOptions, setBulkOptions] = useState(remembered);
  const [useSubfolder, setUseSubfolder] = useState(false);
  const [folderName, setFolderName] = useState(() =>
    playlist.title?.trim() ? playlist.title.trim() : "Playlist",
  );
  const [fileTemplate, setFileTemplate] = useState(
    "{index} - %(title)s [%(id)s].%(ext)s",
  );
  const [page, setPage] = useState(0);
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null);
  const toggleExpanded = useCallback((index: number) => {
    setExpandedIndex((previous) => (previous === index ? null : index));
  }, []);
  const [editor, setEditor] = useState<"bulk" | "naming" | null>(null);
  const editorId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const pageCount = Math.ceil(playlist.entries.length / PLAYLIST_PAGE_SIZE);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const pageStart = currentPage * PLAYLIST_PAGE_SIZE;
  const visibleEntries = playlist.entries.slice(
    pageStart,
    pageStart + PLAYLIST_PAGE_SIZE,
  );

  function changePage(nextPage: number) {
    setPage(nextPage);
    setExpandedIndex(null);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  function queueSelected() {
    if (busy || choices.selectedCount === 0) return;
    const specs = playlist.entries
      .map((entry, index) => ({
        entry,
        index,
        choice: choices.choiceAt(index),
      }))
      .filter(({ choice }) => choice.selected)
      .map(({ entry, index, choice }) => {
        const resolved = resolvePlaylistRule(choice);
        return {
          url: entry.url,
          format: resolved.format,
          outputTemplate: playlistOutputTemplate({
            requestedTemplate: fileTemplate,
            folderName,
            useSubfolder,
            index,
            total: playlist.entries.length,
          }),
          outputDir: choice.outputDir || outputDir,
          extraArgs: resolved.extraArgs,
          title: entry.title,
          playlistItems: null,
          collection: {
            sourceUrl: playlist.originalUrl,
            title: playlist.title,
            index: index + 1,
            total: playlist.entries.length,
          },
        } satisfies JobSpec;
      });
    onQueue(specs);
  }

  return (
    <section className="mt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="m-0 text-body font-semibold">Playlist items</h3>
          <p
            className="mt-1 mb-0 text-mini tabular-nums text-muted"
            role="status"
          >
            {choices.selectedCount} of {playlist.entries.length} selected
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="chip"
            size="toolbar"
            type="button"
            className="min-h-11 max-sm:min-h-13"
            disabled={choices.selectedCount === playlist.entries.length}
            onClick={() => choices.setAllSelected(true)}
          >
            Select all
          </Button>
          <Button
            variant="chip"
            size="toolbar"
            type="button"
            className="min-h-11 max-sm:min-h-13"
            disabled={choices.selectedCount === 0}
            onClick={() => choices.setAllSelected(false)}
          >
            Clear selection
          </Button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="toolbar"
          className="min-h-11 max-sm:min-h-13 flex-1 justify-between"
          aria-expanded={editor === "bulk"}
          aria-controls={editor === "bulk" ? editorId : undefined}
          onClick={() =>
            setEditor((previous) => (previous === "bulk" ? null : "bulk"))
          }
        >
          Edit selected items
          <ChevronDown
            className={cn("size-4", editor === "bulk" && "rotate-180")}
            aria-hidden="true"
          />
        </Button>
        <Button
          variant="outline"
          size="toolbar"
          className="min-h-11 max-sm:min-h-13 flex-1 justify-between"
          aria-expanded={editor === "naming"}
          aria-controls={editor === "naming" ? editorId : undefined}
          onClick={() =>
            setEditor((previous) => (previous === "naming" ? null : "naming"))
          }
        >
          File naming &amp; subfolder
          <ChevronDown
            className={cn("size-4", editor === "naming" && "rotate-180")}
            aria-hidden="true"
          />
        </Button>
      </div>

      {editor === "bulk" && (
        <div
          id={editorId}
          className="mt-3 grid gap-3 rounded-lg border border-border bg-input/70 p-3"
          role="group"
          aria-label="Edit selected items"
        >
          <p className="m-0 text-mini text-muted">
            Changes apply to all {choices.selectedCount} selected items, across
            every page.
          </p>
          <div className="grid grid-cols-3 items-end gap-3 max-sm:grid-cols-2">
            <DownloadQualityFields
              value={bulkOptions}
              onChange={setBulkOptions}
              labelSuffix="for selected items"
            />
            <Button
              variant="accent"
              size="toolbar"
              type="button"
              className="min-h-11 max-sm:min-h-13 max-sm:col-span-2"
              disabled={choices.selectedCount === 0}
              onClick={() => {
                choices.applyRuleToSelected(bulkOptions);
                void rememberDownloadQuality(bulkOptions);
              }}
            >
              Apply to selected
            </Button>
          </div>
        </div>
      )}

      {editor === "naming" && (
        <div
          id={editorId}
          className="mt-3 grid gap-3 rounded-lg border border-border bg-input/70 p-3"
          role="group"
          aria-label="File naming & subfolder"
        >
          <Label className="flex min-h-11 max-sm:min-h-13 cursor-pointer items-center gap-3 text-muted">
            <Checkbox
              checked={useSubfolder}
              onCheckedChange={setUseSubfolder}
            />
            <span className="grid gap-1">
              <strong className="text-compact text-text">
                Save in a playlist subfolder
              </strong>
              <small className="text-mini text-muted">
                Keep this collection together inside the output directory.
              </small>
            </span>
          </Label>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            {useSubfolder && (
              <Label className="grid min-w-0 gap-1.5 text-mini text-muted">
                Folder name
                <Input
                  className="h-11 max-sm:h-13 min-w-0"
                  dir="auto"
                  value={folderName}
                  onChange={(event) => setFolderName(event.currentTarget.value)}
                  placeholder="Playlist title"
                />
              </Label>
            )}
            <Label
              className={cn(
                "grid min-w-0 gap-1.5 text-mini text-muted",
                !useSubfolder && "col-span-full",
              )}
            >
              File template
              <Input
                className="h-11 max-sm:h-13 min-w-0 font-mono"
                value={fileTemplate}
                onChange={(event) => setFileTemplate(event.currentTarget.value)}
                placeholder="{index} - %(title)s [%(id)s].%(ext)s"
              />
            </Label>
          </div>
          <p className="m-0 min-w-0 text-mini text-muted break-all">
            Preview:{" "}
            <code className="text-text">
              {playlistOutputTemplate({
                requestedTemplate: fileTemplate,
                folderName,
                useSubfolder,
                index: 0,
                total: playlist.entries.length,
              })}
            </code>
          </p>
        </div>
      )}

      <div
        ref={listRef}
        className="mt-3 max-h-[min(46vh,520px)] overflow-auto rounded-lg border border-border bg-input [scrollbar-gutter:stable]"
        role="group"
        aria-label="Playlist items"
      >
        {visibleEntries.length === 0 ? (
          <p className="m-0 px-4 py-8 text-center text-compact text-muted">
            No items were found in this playlist.
          </p>
        ) : (
          visibleEntries.map((entry, pageIndex) => {
            const index = pageStart + pageIndex;
            return (
              <PlaylistItem
                key={entry.url + index}
                entry={entry}
                index={index}
                choice={choices.choiceAt(index)}
                outputDir={outputDir}
                expanded={expandedIndex === index}
                onToggle={toggleExpanded}
                onChange={choices.updateChoice}
              />
            );
          })
        )}
      </div>

      {pageCount > 1 && (
        <nav
          className="mt-3 flex items-center justify-center gap-3"
          aria-label="Playlist pages"
        >
          <Button
            variant="outline"
            size="toolbar"
            className="min-h-11 max-sm:min-h-13"
            type="button"
            disabled={currentPage === 0}
            onClick={() => changePage(currentPage - 1)}
          >
            Previous
          </Button>
          <span className="text-compact tabular-nums text-muted">
            Page {currentPage + 1} of {pageCount}
          </span>
          <Button
            variant="outline"
            size="toolbar"
            className="min-h-11 max-sm:min-h-13"
            type="button"
            disabled={currentPage === pageCount - 1}
            onClick={() => changePage(currentPage + 1)}
          >
            Next
          </Button>
        </nav>
      )}

      <PlaylistStorage
        estimate={estimatePlaylist(
          playlist.entries,
          choices.choiceAt,
          outputDir,
        )}
      />
      <div className="sticky bottom-0 z-2 mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-panel py-3">
        <span className="text-compact font-semibold text-muted">
          {choices.selectedCount} selected
        </span>
        <Button
          size="cta"
          className="max-sm:min-h-13 max-sm:w-full"
          onClick={queueSelected}
          disabled={choices.selectedCount === 0 || busy}
        >
          {busy
            ? "Checking output…"
            : choices.selectedCount === 0
              ? "Queue selected videos"
              : `Queue ${choices.selectedCount} video${choices.selectedCount === 1 ? "" : "s"}`}
        </Button>
      </div>
    </section>
  );
}
