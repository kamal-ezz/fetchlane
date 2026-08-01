import type { CSSProperties } from "react";
import { cn } from "../../lib/cn";

export interface ProgressBarProps {
  percent: number | null;
  /** Renders the sliding animation instead of a percent-driven fill width. */
  indeterminate: boolean;
  label: string;
  valueText?: string;
  showValueRange?: boolean;
  /** Utilities for the track: height, background, radius. */
  className?: string;
  /** Utilities for the fill. Callers restyle the fill through this instead of
      reaching into the bar with a descendant selector. */
  fillClassName?: string;
  fillStyle?: CSSProperties;
}

export default function ProgressBar({
  percent,
  indeterminate,
  label,
  valueText,
  showValueRange = false,
  className,
  fillClassName,
  fillStyle,
}: ProgressBarProps) {
  return (
    <div
      className={cn("relative overflow-hidden", className)}
      role="progressbar"
      aria-valuemin={showValueRange ? 0 : undefined}
      aria-valuemax={showValueRange ? 100 : undefined}
      aria-valuenow={percent ?? undefined}
      aria-label={label}
      aria-valuetext={valueText}
    >
      <div
        className={cn(
          "h-full transition-[width] duration-200 ease-out",
          indeterminate &&
            "w-[40%] animate-progress-slide motion-reduce:w-full motion-reduce:animate-none",
          fillClassName,
        )}
        style={indeterminate ? fillStyle : { width: `${percent ?? 0}%`, ...fillStyle }}
      />
    </div>
  );
}
