import type { DependencyHealth } from "../lib/types";
import "./DependencyBanner.css";

interface DependencyBannerProps {
  ffmpeg: DependencyHealth;
  onOpenSettings: () => void;
  onRefresh: () => void;
}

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
      className={`dependency-banner dependency-banner--${status}`}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      aria-busy={isChecking}
      aria-labelledby="dependency-banner-title"
    >
      <span className="dependency-banner__signal" aria-hidden="true" />
      <div className="dependency-banner__body">
        <div className="dependency-banner__heading">
          <h2 id="dependency-banner-title">{title}</h2>
          <span className="dependency-banner__status">{statusLabel}</span>
        </div>
        <p>{detail}</p>
        <p className="dependency-banner__note">
          Basic downloads work without FFmpeg, but merging, conversion, and
          audio extraction may require it.
        </p>
      </div>
      <div className="dependency-banner__actions">
        <button type="button" onClick={onRefresh} disabled={isChecking}>
          Refresh
        </button>
        <button
          type="button"
          className="dependency-banner__settings"
          onClick={onOpenSettings}
        >
          Open settings
        </button>
      </div>
    </section>
  );
}
