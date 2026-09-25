import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { List, Plus, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";

export type AppView = "download" | "downloads";

interface Props {
  view: AppView;
  activeCount: number;
  onChange: (view: AppView) => void;
}

export default function PrimaryNavigation({
  view,
  activeCount,
  onChange,
}: Props) {
  return (
    <Tabs value={view} onValueChange={(value) => onChange(value as AppView)}>
      <nav
        className="mx-auto flex w-full max-w-[900px] gap-1 border-b border-border px-4 pt-2"
        aria-label="Primary views"
      >
        <TabsList className="flex flex-wrap">
          <NavigationTab
            value="download"
            icon={Plus}
            active={view === "download"}
          >
            New
          </NavigationTab>
          <NavigationTab
            value="downloads"
            icon={List}
            active={view === "downloads"}
          >
            Downloads
            {activeCount > 0 && (
              <Badge className="min-w-[18px] text-micro" variant="default">
                {activeCount}
              </Badge>
            )}
          </NavigationTab>
        </TabsList>
      </nav>
    </Tabs>
  );
}

function NavigationTab({
  value,
  icon: IconComponent,
  active,
  children,
}: {
  value: AppView;
  icon: LucideIcon;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <TabsTrigger
      value={value}
      className={cn(
        "-mb-px inline-flex cursor-pointer items-center gap-[0.45rem] rounded-t-md border-b-2 border-transparent px-4 py-[0.6rem] text-body font-medium text-muted hover:text-inherit",
        active && "border-b-accent text-accent",
      )}
    >
      <span className="inline-grid size-4 shrink-0 place-items-center opacity-85">
        <IconComponent size={16} strokeWidth={1.8} aria-hidden="true" />
      </span>
      {children}
    </TabsTrigger>
  );
}
