import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Icon from "@/components/Icon";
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
          <NavigationTab value="download" icon="download" active={view === "download"}>
            Download
          </NavigationTab>
          <NavigationTab value="queue" icon="list" active={view === "queue"}>
            Queue
            {activeCount > 0 && (
              <Badge className="min-w-[18px] text-[0.7rem]" variant="default">
                {activeCount}
              </Badge>
            )}
          </NavigationTab>
          <NavigationTab value="history" icon="history" active={view === "history"}>
            History
            {historyCount > 0 && (
              <Badge className="min-w-[18px] text-[0.7rem]" variant="secondary">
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
  icon,
  active,
  children,
}: {
  value: AppView;
  icon: "download" | "list" | "history";
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <TabsTrigger
      value={value}
      className={cn(
        "-mb-px inline-flex cursor-pointer items-center gap-[0.45rem] rounded-t-md border-b-2 border-transparent px-4 py-[0.6rem] text-[0.9rem] font-medium text-muted hover:text-inherit",
        active && "border-b-accent text-accent",
      )}
    >
      <span className="inline-grid size-4 shrink-0 place-items-center opacity-85">
        <Icon name={icon} />
      </span>
      {children}
    </TabsTrigger>
  );
}
