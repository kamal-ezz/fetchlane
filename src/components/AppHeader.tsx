import logoUrl from "@/assets/logo.svg";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { YtdlpStatus } from "@/lib/types";
import Icon from "@/components/Icon";

const H = {
  root:
    "grid h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto] items-stretch border-b border-border bg-panel select-none app-drag " +
    "[&_button]:app-no-drag",
  brand: "flex min-w-0 items-center gap-2 px-4 text-base font-bold",
  logo: "inline-flex size-5 shrink-0 [&>img]:block [&>img]:size-full [&>img]:rounded-[5px]",
  actions: "flex h-full items-stretch app-no-drag",
  action:
    "relative inline-grid h-full w-10 cursor-pointer place-items-center p-0 text-muted hover:bg-hover hover:text-text",
  statusDot:
    "absolute top-[7px] right-[7px] size-[7px] rounded-full border-[1.5px] border-panel",
  windowControls: "flex h-full",
  windowControl:
    "inline-flex h-full w-10 cursor-pointer items-center justify-center p-0 text-muted hover:bg-hover hover:text-inherit",
  close: "hover:!bg-[#e54848] hover:!text-white",
} as const;

const YTDLP_DOT: Record<string, string> = {
  updating: "bg-accent",
  error: "bg-danger",
};

interface AppHeaderProps {
  platform: NodeJS.Platform;
  isMaximized: boolean;
  ytdlpStatus: YtdlpStatus;
  onOpenSettings: () => void;
}

function ytdlpIndicator(status: YtdlpStatus) {
  const tone =
    status.phase === "error"
      ? "error"
      : status.phase === "updating"
        ? "updating"
        : status.updateAvailable
          ? "available"
          : "ready";
  const hint =
    status.phase === "checking"
      ? "Checking for updates"
      : status.phase === "updating"
        ? "Updating"
        : status.error
          ? "Update failed"
          : status.updateAvailable && status.latestKnown
            ? `Update ${status.latestKnown}`
            : "Up to date";
  return { tone, hint };
}

export default function AppHeader({
  platform,
  isMaximized,
  ytdlpStatus,
  onOpenSettings,
}: AppHeaderProps) {
  const isMac = platform === "darwin";
  const { tone, hint } = ytdlpIndicator(ytdlpStatus);

  return (
    <header className={cn(H.root, isMac && "pl-[76px]")}>
      {isMac ? (
        <div aria-hidden="true" />
      ) : (
        <div className={H.brand}>
          <span className={H.logo} aria-hidden="true">
            <img src={logoUrl} alt="" />
          </span>
          <span>Fetchlane</span>
        </div>
      )}
      <div className={H.actions}>
        <button
          className={H.action}
          onClick={onOpenSettings}
          title={tone === "ready" ? "Settings" : `Settings — ${hint}`}
          aria-label="Open settings"
        >
          <Icon name="settings" size={18} />
          {tone !== "ready" && (
            <span
              className={cn(H.statusDot, YTDLP_DOT[tone] ?? "bg-warn")}
              aria-hidden="true"
            />
          )}
        </button>
        {!isMac && (
          <div className={H.windowControls}>
            <button
              className={H.windowControl}
              onClick={() => void api.windowMinimize()}
              title="Minimize"
              aria-label="Minimize"
            >
              <Icon name="window-minimize" size={10} />
            </button>
            <button
              className={H.windowControl}
              onClick={() => void api.windowToggleMaximize()}
              title={isMaximized ? "Restore" : "Maximize"}
              aria-label={isMaximized ? "Restore" : "Maximize"}
            >
              <Icon
                name={isMaximized ? "window-restore" : "window-maximize"}
                size={10}
              />
            </button>
            <button
              className={cn(H.windowControl, H.close)}
              onClick={() => void api.windowClose()}
              title="Close"
              aria-label="Close"
            >
              <Icon name="window-close" size={10} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
