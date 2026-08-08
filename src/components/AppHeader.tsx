import logoUrl from "@/assets/logo.svg";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { Maximize2, Minimize2, Minus, Settings2, X } from "lucide-react";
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
        <div className="flex min-w-0 items-center gap-2 px-4 text-lead font-bold">
          <span className="inline-flex size-5 shrink-0" aria-hidden="true">
            <img
              className="block size-full rounded-[5px]"
              src={logoUrl}
              alt=""
            />
          </span>
          <span>Fetchlane</span>
        </div>
      )}
      <div className="app-no-drag flex h-full items-stretch">
        <Button
          variant="ghost"
          size="icon"
          className="app-no-drag h-full w-10 text-muted"
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Open settings"
        >
          <Settings2 size={18} strokeWidth={1.8} aria-hidden="true" />
        </Button>
        {!isMac && (
          <div className="flex h-full">
            <Button
              variant="ghost"
              size="icon"
              className="app-no-drag h-full w-10 text-muted"
              onClick={() => void api.windowMinimize()}
              title="Minimize"
              aria-label="Minimize"
            >
              <Minus size={10} strokeWidth={1.8} aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="app-no-drag h-full w-10 text-muted"
              onClick={() => void api.windowToggleMaximize()}
              title={isMaximized ? "Restore" : "Maximize"}
              aria-label={isMaximized ? "Restore" : "Maximize"}
            >
              {isMaximized ? (
                <Minimize2 size={10} strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <Maximize2 size={10} strokeWidth={1.8} aria-hidden="true" />
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="app-no-drag h-full w-10 text-muted hover:bg-[#e54848] hover:text-white"
              onClick={() => void api.windowClose()}
              title="Close"
              aria-label="Close"
            >
              <X size={10} strokeWidth={1.8} aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>
    </header>
  );
}
