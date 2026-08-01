import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { setDefaultOutputDir, settings, useStore } from "../lib/stores";
import { errorMessage, folderLabel } from "../lib/format";
import Icon from "./Icon";
import { cn } from "../lib/cn";

const HEADING =
  "mx-2 mt-[0.35rem] mb-1 text-[0.7rem] font-semibold tracking-[0.06em] text-muted uppercase";
const OPTION =
  "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-[0.4rem] text-left text-inherit hover:bg-hover focus-visible:bg-hover";
const CHECK = "w-[0.9rem] shrink-0 text-[0.8rem] text-accent";
const LABELS = "flex min-w-0 flex-1 flex-col";
const LABEL_NAME = "truncate text-[0.85rem] font-semibold";
/** RTL direction keeps the tail of a long path visible instead of its head. */
const LABEL_PATH = "truncate text-left text-[0.72rem] text-muted [direction:rtl]";
const POPOVER_OFFSET = "absolute top-[calc(100%+6px)] right-0 z-30";

/**
 * Topbar chip for the default download folder: opens it, switches to a
 * recently used one, or picks a new one without a trip through Settings.
 */
export default function OutputDirMenu() {
  const $settings = useStore(settings);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!$settings.outputDir) return null;

  const recents = $settings.recentOutputDirs.filter(
    (dir) => dir !== $settings.outputDir,
  );

  async function choose(dir: string) {
    setError(null);
    setOpen(false);
    try {
      await setDefaultOutputDir(dir);
    } catch (saveError) {
      setError(`Couldn’t save the folder: ${errorMessage(saveError)}`);
    }
  }

  async function browse() {
    setError(null);
    try {
      const result = (await api.showOpenDialog({
        properties: ["openDirectory", "createDirectory"],
        defaultPath: $settings.outputDir,
      })) as { canceled: boolean; filePaths: string[] };
      if (result.canceled || !result.filePaths.length) return;
      await choose(result.filePaths[0]);
    } catch (browseError) {
      setOpen(false);
      setError(`Couldn’t open the folder picker: ${errorMessage(browseError)}`);
    }
  }

  return (
    <div className="relative inline-flex" ref={rootRef}>
      <button
        className="inline-flex max-w-[240px] cursor-pointer items-center gap-[0.4rem] overflow-hidden rounded-md px-[0.55rem] py-[0.3rem] text-[0.85rem] text-muted hover:bg-hover hover:text-inherit"
        ref={triggerRef}
        onClick={() => setOpen((prev) => !prev)}
        title={`Download folder — ${$settings.outputDir}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Icon name="folder" size={14} />
        <span className="truncate">{folderLabel($settings.outputDir)}</span>
        <Icon name="chevron-down" size={12} />
      </button>

      {open && (
        <div
          className={cn(
            POPOVER_OFFSET,
            "min-w-[260px] max-w-[360px] rounded-[10px] border border-border bg-panel p-[0.35rem] shadow-[0_12px_30px_rgb(0_0_0/0.18)] app-no-drag",
          )}
          role="menu"
        >
          <p className={HEADING}>Download folder</p>
          <button
            className={OPTION}
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void api.openPath($settings.outputDir);
            }}
            title={$settings.outputDir}
          >
            <span className={CHECK} aria-hidden="true">
              ✓
            </span>
            <span className={LABELS}>
              <strong className={LABEL_NAME}>
                {folderLabel($settings.outputDir)}
              </strong>
              <small className={LABEL_PATH}>{$settings.outputDir}</small>
            </span>
            <span className="text-[0.72rem] text-muted">Open</span>
          </button>

          {recents.length > 0 && (
            <>
              <p className={HEADING}>Recent</p>
              {recents.map((dir) => (
                <button
                  className={OPTION}
                  role="menuitem"
                  key={dir}
                  onClick={() => void choose(dir)}
                  title={`Use ${dir} for new downloads`}
                >
                  <span className={CHECK} aria-hidden="true" />
                  <span className={LABELS}>
                    <strong className={LABEL_NAME}>{folderLabel(dir)}</strong>
                    <small className={LABEL_PATH}>{dir}</small>
                  </span>
                </button>
              ))}
            </>
          )}

          <button
            className={cn(
              OPTION,
              "mt-1 rounded-t-none border-t border-border pt-2",
            )}
            role="menuitem"
            onClick={() => void browse()}
          >
            <span className={CHECK} aria-hidden="true" />
            <span className={LABELS}>
              <strong className={LABEL_NAME}>Choose folder…</strong>
            </span>
          </button>
        </div>
      )}

      {error && (
        <p
          className={cn(
            POPOVER_OFFSET,
            "m-0 max-w-[320px] rounded-md border border-border bg-panel px-[0.55rem] py-[0.4rem] text-[0.78rem] text-danger",
          )}
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
}
