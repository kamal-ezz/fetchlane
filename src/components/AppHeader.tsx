import logoUrl from "@/assets/logo.svg";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  Maximize2,
  Minimize2,
  Minus,
  Settings2,
  VenetianMask,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type AppView = "download" | "downloads";

interface AppHeaderProps {
  platform: NodeJS.Platform;
  isMaximized: boolean;
  view: AppView;
  activeCount: number;
  incognito: boolean;
  onViewChange: (view: AppView) => void;
  onToggleIncognito: () => void;
  onOpenSettings: () => void;
}

const ICON = { size: 16, strokeWidth: 1.8, "aria-hidden": true } as const;

// The title bar doubles as the app's navigation: the brand, the two views,
// app actions, then the window controls. Empty space drags the window.
export default function AppHeader({
  platform,
  isMaximized,
  view,
  activeCount,
  incognito,
  onViewChange,
  onToggleIncognito,
  onOpenSettings,
}: AppHeaderProps) {
  const isMac = platform === "darwin";

  return (
    <header
      className={cn(
        "app-drag flex h-11 shrink-0 items-stretch border-b border-border bg-bg select-none",
        isMac ? "pl-[76px]" : "pl-4 max-sm:pl-2",
      )}
    >
      {!isMac && (
        <div className="flex items-center gap-2 pr-4 text-body font-semibold max-sm:hidden">
          <img className="block size-5 shrink-0" src={logoUrl} alt="" />
          <span className="max-md:hidden">Fetchlane</span>
        </div>
      )}
      <Tabs
        value={view}
        onValueChange={(value) => onViewChange(value as AppView)}
      >
        <nav className="h-full" aria-label="Primary views">
          <TabsList className="app-no-drag flex h-full items-stretch gap-1 max-sm:gap-0">
            <ViewTab value="download" active={view === "download"}>
              New
            </ViewTab>
            <ViewTab value="downloads" active={view === "downloads"}>
              Downloads
              {activeCount > 0 && (
                <Badge
                  className="min-w-5 px-1.5 py-0 text-micro"
                  variant="secondary"
                >
                  {activeCount}
                </Badge>
              )}
            </ViewTab>
          </TabsList>
        </nav>
      </Tabs>
      <div className="min-w-2 flex-1" aria-hidden="true" />
      <div className="app-no-drag flex items-center gap-1 pr-2 max-sm:gap-0 max-sm:pr-1">
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            "gap-1.5 px-2",
            incognito
              ? "bg-accent text-accent-contrast hover:bg-accent/90 hover:text-accent-contrast"
              : "text-muted",
          )}
          aria-label="Incognito"
          aria-pressed={incognito}
          title={
            incognito
              ? "Incognito is on: new downloads leave history when Fetchlane quits"
              : "Incognito: new downloads appear in history only until Fetchlane quits"
          }
          onClick={onToggleIncognito}
        >
          <VenetianMask {...ICON} />
          {incognito && <span className="max-sm:hidden">Incognito</span>}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="px-2 text-muted"
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Open settings"
        >
          <Settings2 {...ICON} />
        </Button>
      </div>
      {!isMac && (
        <div className="app-no-drag flex items-stretch border-l border-border">
          <WindowButton label="Minimize" onClick={() => api.windowMinimize()}>
            <Minus {...ICON} />
          </WindowButton>
          <WindowButton
            label={isMaximized ? "Restore" : "Maximize"}
            onClick={() => api.windowToggleMaximize()}
          >
            {isMaximized ? <Minimize2 {...ICON} /> : <Maximize2 {...ICON} />}
          </WindowButton>
          <WindowButton
            label="Close"
            className="hover:bg-[#e54848] hover:text-white"
            onClick={() => api.windowClose()}
          >
            <X {...ICON} />
          </WindowButton>
        </div>
      )}
    </header>
  );
}

function ViewTab({
  value,
  active,
  children,
}: {
  value: AppView;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <TabsTrigger
      value={value}
      className={cn(
        "-mb-px inline-flex cursor-pointer items-center gap-2 border-b-2 border-transparent px-2.5 pt-0.5 max-sm:px-1.5 text-body font-medium text-muted transition-colors duration-150 motion-reduce:transition-none hover:text-text",
        active && "border-accent text-text",
      )}
    >
      {children}
    </TabsTrigger>
  );
}

function WindowButton({
  label,
  className,
  onClick,
  children,
}: {
  label: string;
  className?: string;
  onClick: () => Promise<unknown>;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn(
        "h-full w-11 rounded-none text-muted max-sm:w-8",
        className,
      )}
      onClick={() => void onClick()}
      title={label}
      aria-label={label}
    >
      {children}
    </Button>
  );
}
