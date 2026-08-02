import { useId, useState } from "react";
import { api } from "@/lib/api";
import { rememberOutputDir, settings } from "@/stores/settings";
import { useStore } from "@/stores/store";
import { folderLabel } from "@/lib/format";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface Props {
  value: string;
  onChange: (dir: string) => void;
  inheritLabel?: string;
  inheritDir?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  ariaLabel?: string;
  id?: string;
}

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
              "min-h-[34px] max-w-full text-compact",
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
          className="h-auto shrink-0 px-3 text-compact"
          onClick={() => void browse()}
          disabled={disabled}
        >
          Browse…
        </Button>
      </div>
      {error && (
        <small id={errorId} className="text-compact text-danger" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
