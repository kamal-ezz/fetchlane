import { useId, useState } from "react";
import { api } from "@/lib/api";
import { rememberOutputDir, settings, useStore } from "@/lib/stores";
import { errorMessage, folderLabel } from "@/lib/format";
import { cn } from "@/lib/cn";
import Button from "@/components/ui/Button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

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
  /** Extra presentation classes for the destination select trigger. */
  triggerClassName?: string;
  ariaLabel?: string;
  /** Set when an external <label htmlFor> points at the select. */
  id?: string;
}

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
  triggerClassName,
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
    setError(null);
    onChange(next);
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <div className="flex min-w-0 items-stretch gap-2">
        <Select
          value={value}
          disabled={disabled}
          onValueChange={(next) => handleChange(next ?? "")}
        >
          <SelectTrigger
            className={cn(
              "min-h-[34px] max-w-full text-[0.85rem]",
              triggerClassName,
            )}
            id={id}
            aria-label={ariaLabel ?? "Download folder"}
            aria-describedby={error ? errorId : undefined}
            title={value || inheritDir || undefined}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {inheritLabel && <SelectItem value="">{inheritLabel}</SelectItem>}
            {options.map((dir) => (
              <SelectItem key={dir} value={dir}>
                {folderLabel(dir)}
                {dir === $settings.outputDir ? " (default)" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="outline"
          className="h-auto shrink-0 px-3 text-[0.82rem]"
          onClick={() => void browse()}
          disabled={disabled}
        >
          Browse…
        </Button>
      </div>
      {error && (
        <small id={errorId} className="text-[0.78rem] text-danger" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
