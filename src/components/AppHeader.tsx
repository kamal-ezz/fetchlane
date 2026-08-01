import logoUrl from "@/assets/logo.svg";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import Icon from "@/components/Icon";
import { Button } from "@/components/ui/button";

interface AppHeaderProps {
  platform: NodeJS.Platform;
  isMaximized: boolean;
  onOpenSettings: () => void;
}

export default function AppHeader({
  platform,
  isMaximized,
  onOpenSettings,
}: AppHeaderProps) {
  const isMac = platform === "darwin";

  return (
    <header
      className={cn(
        "app-drag grid h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto] items-stretch border-b border-border bg-panel select-none",
        isMac && "pl-[76px]",
      )}
    >
      {isMac ? (
        <div aria-hidden="true" />
      ) : (
        <div className="flex min-w-0 items-center gap-2 px-4 text-base font-bold">
          <span className="inline-flex size-5 shrink-0" aria-hidden="true">
            <img className="block size-full rounded-[5px]" src={logoUrl} alt="" />
          </span>
          <span>Fetchlane</span>
        </div>
      )}
      <div className="app-no-drag flex h-full items-stretch">
        <Button variant="ghost"
          className="app-no-drag inline-grid h-full w-10 cursor-pointer place-items-center p-0 text-muted hover:bg-hover hover:text-text"
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Open settings"
        >
          <Icon name="settings" size={18} />
        </Button>
        {!isMac && (
          <div className="flex h-full">
            <Button variant="ghost"
              className="app-no-drag inline-flex h-full w-10 cursor-pointer items-center justify-center p-0 text-muted hover:bg-hover hover:text-inherit"
              onClick={() => void api.windowMinimize()}
              title="Minimize"
              aria-label="Minimize"
            >
              <Icon name="window-minimize" size={10} />
            </Button>
            <Button variant="ghost"
              className="app-no-drag inline-flex h-full w-10 cursor-pointer items-center justify-center p-0 text-muted hover:bg-hover hover:text-inherit"
              onClick={() => void api.windowToggleMaximize()}
              title={isMaximized ? "Restore" : "Maximize"}
              aria-label={isMaximized ? "Restore" : "Maximize"}
            >
              <Icon
                name={isMaximized ? "window-restore" : "window-maximize"}
                size={10}
              />
            </Button>
            <Button variant="ghost"
              className="app-no-drag inline-flex h-full w-10 cursor-pointer items-center justify-center p-0 text-muted hover:bg-[#e54848] hover:text-white"
              onClick={() => void api.windowClose()}
              title="Close"
              aria-label="Close"
            >
              <Icon name="window-close" size={10} />
            </Button>
          </div>
        )}
      </div>
    </header>
  );
}
