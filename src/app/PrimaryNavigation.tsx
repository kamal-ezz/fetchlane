import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Download, History, List, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";

export type AppView = "download" | "queue" | "history";

interface Props {
  view: AppView;
  activeCount: number;
  historyCount: number;
  onChange: (view: AppView) => void;
}

export default function PrimaryNavigation({
  view,
  activeCount,
  historyCount,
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
            icon={Download}
            active={view === "download"}
          >
            Download
          </NavigationTab>
          <NavigationTab value="queue" icon={List} active={view === "queue"}>
            Queue
            {activeCount > 0 && (
              <Badge className="min-w-[18px] text-micro" variant="default">
                {activeCount}
              </Badge>
            )}
          </NavigationTab>
          <NavigationTab
            value="history"
            icon={History}
            active={view === "history"}
          >
            History
            {historyCount > 0 && (
              <Badge className="min-w-[18px] text-micro" variant="secondary">
                {historyCount}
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
