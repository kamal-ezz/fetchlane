import { Label } from "@/components/ui/label";
import PlaylistSelect from "./PlaylistSelect";
import {
  DOWNLOAD_TYPES,
  isAudioDownloadType,
  normalizeDownloadQuality,
  qualityOptionsForType,
  type DownloadQualityOptions,
} from "./playlist-options";

export default function DownloadQualityFields({
  value,
  onChange,
  labelSuffix,
  disabled,
}: {
  value: DownloadQualityOptions;
  onChange: (value: DownloadQualityOptions) => void;
  labelSuffix: string;
  disabled?: boolean;
}) {
  return (
    <>
      <Label className="grid min-w-0 gap-1.5 text-mini text-muted">
        Quality
        <PlaylistSelect
          label={`Quality ${labelSuffix}`}
          value={value.quality}
          options={qualityOptionsForType(value.type)}
          disabled={disabled || isAudioDownloadType(value.type)}
          onValueChange={(quality) => onChange({ ...value, quality })}
        />
      </Label>
      <Label className="grid min-w-0 gap-1.5 text-mini text-muted">
        Type
        <PlaylistSelect
          label={`Type ${labelSuffix}`}
          value={value.type}
          options={DOWNLOAD_TYPES}
          disabled={disabled}
          onValueChange={(type) =>
            onChange(normalizeDownloadQuality({ ...value, type }))
          }
        />
      </Label>
    </>
  );
}
