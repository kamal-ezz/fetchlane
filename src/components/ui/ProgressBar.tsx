import type { CSSProperties } from "react";
import "./progress-bar.css";

export interface ProgressBarProps {
  percent: number | null;
  /** Renders the sliding animation instead of a percent-driven fill width. */
  indeterminate: boolean;
  label: string;
  valueText?: string;
  showValueRange?: boolean;
  className?: string;
  fillStyle?: CSSProperties;
}

export default function ProgressBar({
  percent,
  indeterminate,
  label,
  valueText,
  showValueRange = false,
  className,
  fillStyle,
}: ProgressBarProps) {
  return (
    <div
      className={["ui-progress-bar", indeterminate ? "indeterminate" : "", className]
        .filter(Boolean)
        .join(" ")}
      role="progressbar"
      aria-valuemin={showValueRange ? 0 : undefined}
      aria-valuemax={showValueRange ? 100 : undefined}
      aria-valuenow={percent ?? undefined}
      aria-label={label}
      aria-valuetext={valueText}
    >
      <div
        className="ui-progress-bar-fill"
        style={{ width: indeterminate ? "100%" : `${percent ?? 0}%`, ...fillStyle }}
      />
    </div>
  );
}
