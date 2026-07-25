import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { setDefaultOutputDir, settings, useStore } from "../lib/stores";
import { errorMessage, folderLabel } from "../lib/format";
import Icon from "./Icon";
import "./OutputDirMenu.css";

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
    <div className="output-dir-menu" ref={rootRef}>
      <button
        className="dir"
        ref={triggerRef}
        onClick={() => setOpen((prev) => !prev)}
        title={`Download folder — ${$settings.outputDir}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Icon name="folder" size={14} />
        <span>{folderLabel($settings.outputDir)}</span>
        <Icon name="chevron-down" size={12} />
      </button>

      {open && (
        <div className="output-dir-popover" role="menu">
          <p className="output-dir-heading">Download folder</p>
          <button
            className="output-dir-option current"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void api.openPath($settings.outputDir);
            }}
            title={$settings.outputDir}
          >
            <span className="output-dir-check" aria-hidden="true">
              ✓
            </span>
            <span className="output-dir-labels">
              <strong>{folderLabel($settings.outputDir)}</strong>
              <small>{$settings.outputDir}</small>
            </span>
            <span className="output-dir-hint">Open</span>
          </button>

          {recents.length > 0 && (
            <>
              <p className="output-dir-heading">Recent</p>
              {recents.map((dir) => (
                <button
                  className="output-dir-option"
                  role="menuitem"
                  key={dir}
                  onClick={() => void choose(dir)}
                  title={`Use ${dir} for new downloads`}
                >
                  <span className="output-dir-check" aria-hidden="true" />
                  <span className="output-dir-labels">
                    <strong>{folderLabel(dir)}</strong>
                    <small>{dir}</small>
                  </span>
                </button>
              ))}
            </>
          )}

          <button
            className="output-dir-option browse"
            role="menuitem"
            onClick={() => void browse()}
          >
            <span className="output-dir-check" aria-hidden="true" />
            <span className="output-dir-labels">
              <strong>Choose folder…</strong>
            </span>
          </button>
        </div>
      )}

      {error && (
        <p className="output-dir-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
