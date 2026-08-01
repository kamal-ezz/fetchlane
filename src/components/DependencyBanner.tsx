import type { DependencyHealth } from "../lib/types";
import { cn } from "../lib/cn";

interface DependencyBannerProps {
  ffmpeg: DependencyHealth;
  onOpenSettings: () => void;
  onRefresh: () => void;
}

/** `--signal` and `--tint` are set on the root and drive every accented part,
    so the warn/error switch stays a single decision. */
const BUTTON =
  "min-h-8 cursor-pointer rounded-md border border-border bg-panel px-[0.68rem] py-[0.35rem] text-[0.78rem] font-[650] whitespace-nowrap text-inherit " +
  "enabled:hover:border-[color-mix(in_srgb,var(--signal)_55%,var(--border))] enabled:hover:bg-[color-mix(in_srgb,var(--signal)_8%,var(--panel))] " +
  "focus-visible:outline-[var(--signal)] disabled:cursor-wait disabled:opacity-62";

export default function DependencyBanner({
  ffmpeg,
  onOpenSettings,
  onRefresh,
}: DependencyBannerProps) {
  const status = ffmpeg.status;
  if (status === "ready") return null;

  const isChecking = status === "checking";
  const isError = status === "error";
  const title = isChecking
    ? "Checking FFmpeg"
    : isError
      ? "FFmpeg check failed"
      : "FFmpeg is not available";
  const detail = isChecking
    ? "Checking whether FFmpeg is installed."
    : isError
      ? ffmpeg.error ?? ffmpeg.message
      : "Install FFmpeg to unlock more download options.";
  const statusLabel = isChecking ? "Checking" : isError ? "Error" : "Missing";

  return (
    <section
      className={cn(
        isError
          ? "[--signal:var(--danger)] [--tint:color-mix(in_srgb,var(--danger)_9%,var(--panel))]"
          : "[--signal:var(--warn)] [--tint:color-mix(in_srgb,var(--warn)_10%,var(--panel))]",
        "mb-4 grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[0.8rem]",
        "rounded-[10px] border border-[color-mix(in_srgb,var(--signal)_48%,var(--border))] bg-[var(--tint)] px-[0.85rem] py-[0.72rem] text-inherit",
        "max-sm:grid-cols-[auto_minmax(0,1fr)]",
      )}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      aria-busy={isChecking}
      aria-labelledby="dependency-banner-title"
    >
      <span
        className={cn(
          "mt-[0.38rem] size-[0.58rem] self-start rounded-full bg-[var(--signal)]",
          "shadow-[0_0_0_4px_color-mix(in_srgb,var(--signal)_13%,transparent)]",
          isChecking && "animate-signal-pulse motion-reduce:animate-none",
        )}
        aria-hidden="true"
      />
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 id="dependency-banner-title" className="text-[0.9rem] leading-tight">
            {title}
          </h2>
          <span className="text-[0.68rem] leading-none font-[750] tracking-[0.08em] text-[var(--signal)] uppercase">
            {statusLabel}
          </span>
        </div>
        <p className="mt-[0.2rem] text-[0.8rem] leading-[1.4] text-muted">{detail}</p>
        <p className="mt-[0.12rem] text-[0.8rem] leading-[1.4] text-[color-mix(in_srgb,var(--muted)_82%,var(--text))]">
          Basic downloads work without FFmpeg, but merging, conversion, and
          audio extraction may require it.
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-[0.35rem] max-sm:col-start-2">
        <button
          type="button"
          className={BUTTON}
          onClick={onRefresh}
          disabled={isChecking}
        >
          Refresh
        </button>
        <button
          type="button"
          className={cn(
            BUTTON,
            "border-[color-mix(in_srgb,var(--signal)_52%,var(--border))] bg-[color-mix(in_srgb,var(--signal)_13%,var(--panel))]",
          )}
          onClick={onOpenSettings}
        >
          Open settings
        </button>
      </div>
    </section>
  );
}
