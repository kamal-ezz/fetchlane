import { buttonVariants } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import SettingsField from "@/features/settings/SettingsField";
import { cn } from "@/lib/cn";
import {
  SPONSORBLOCK_CATEGORIES,
  type SponsorBlockCategory,
  type SponsorBlockConfig,
} from "@/lib/types";

interface Props {
  value: SponsorBlockConfig;
  onChange: (value: SponsorBlockConfig) => void;
}

export default function SponsorBlockSettings({ value, onChange }: Props) {
  return (
    <section className="grid gap-4 border-t border-border pt-4">
      <div>
        <h4 className="text-lead font-bold">SponsorBlock</h4>
        <p className="m-0 leading-[1.45] text-muted">
          Mark or remove community-reported segments from YouTube downloads.
        </p>
      </div>
      <SettingsField className="max-w-[360px]">
        <span className="font-semibold">Action</span>
        <Select
          value={value.action}
          onValueChange={(action) =>
            onChange({
              ...value,
              action: (action ?? "none") as SponsorBlockConfig["action"],
            })
          }
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Off</SelectItem>
            <SelectItem value="mark">Mark chapters</SelectItem>
            <SelectItem value="remove">Remove segments</SelectItem>
          </SelectContent>
        </Select>
      </SettingsField>
      {value.action !== "none" && (
        <ToggleGroup
          multiple
          aria-label="SponsorBlock categories"
          className="gap-[0.6rem]"
          value={value.categories}
          onValueChange={(categories: SponsorBlockCategory[]) =>
            onChange({ ...value, categories })
          }
        >
          {SPONSORBLOCK_CATEGORIES.map((category) => (
            <ToggleGroupItem
              key={category}
              value={category}
              className={cn(
                buttonVariants({ variant: "outline", size: "toolbar" }),
                "rounded-full capitalize data-[pressed]:border-edge-accent data-[pressed]:bg-accent/12 data-[pressed]:text-accent",
              )}
            >
              {category}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
    </section>
  );
}
