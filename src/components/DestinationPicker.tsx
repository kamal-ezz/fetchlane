import { useId, useState } from "react";
import { api } from "../lib/api";
import { rememberOutputDir, settings, useStore } from "../lib/stores";
import { errorMessage, folderLabel } from "../lib/format";
import { cn } from "../lib/cn";

interface Props {
  /** Absolute folder, or "" when `inheritLabel` is set and the value is inherited. */
  value: string;
  onChange: (dir: string) => void;
  /** Adds an inherit option ("" value) with this label — used by playlist rows. */
  inheritLabel?: string;
  /** Folder the inherit option resolves to, shown as its tooltip. */
  inheritDir?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  /** Set when an external <label htmlFor> points at the select. */
  id?: string;
}

const BROWSE = "__browse__";

/**
 * Folder chooser backed by the default download folder plus recently used
 * ones, so switching where a download lands is one click and picking a brand
 * new folder is two.
 */
export default function DestinationPicker({
  value,
  onChange,
  inheritLabel,
  inheritDir,
  disabled,
  className,
  ariaLabel,
  id,
}: Props) {
  const $settings = useStore(settings);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  const options = [
    ...($settings.outputDir ? [$settings.outputDir] : []),
    ...$settings.recentOutputDirs.filter((dir) => dir !== $settings.outputDir),
    // A folder picked moments ago may not have reached the store yet.
    ...(value &&
    value !== $settings.outputDir &&
    !$settings.recentOutputDirs.includes(value)
      ? [value]
      : []),
  ];

  async function browse() {
    setError(null);
    try {
      const result = (await api.showOpenDialog({
        properties: ["openDirectory", "createDirectory"],
        defaultPath: value || $settings.outputDir || undefined,
      })) as { canceled: boolean; filePaths: string[] };
      if (result.canceled || !result.filePaths.length) return;
      const picked = result.filePaths[0];
      onChange(picked);
      await rememberOutputDir(picked);
    } catch (browseError) {
      setError(`Couldn’t open the folder picker: ${errorMessage(browseError)}`);
    }
  }

  function handleChange(next: string) {
    if (next === BROWSE) {
      void browse();
      return;
    }
    setError(null);
    onChange(next);
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <select
        className="min-h-[34px] max-w-full overflow-hidden text-ellipsis rounded-md border border-border bg-input px-[0.55rem] py-[0.35rem] text-[0.85rem] text-inherit disabled:opacity-60"
        id={id}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel ?? "Download folder"}
        aria-describedby={error ? errorId : undefined}
        title={value || inheritDir || undefined}
        onChange={(event) => handleChange(event.currentTarget.value)}
      >
        {inheritLabel && (
          <option value="" title={inheritDir}>
            {inheritLabel}
          </option>
        )}
        {options.map((dir) => (
          <option key={dir} value={dir} title={dir}>
            {folderLabel(dir)}
            {dir === $settings.outputDir ? " (default)" : ""}
          </option>
        ))}
        <option value={BROWSE}>Choose folder…</option>
      </select>
      {error && (
        <small id={errorId} className="text-[0.78rem] text-danger" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
