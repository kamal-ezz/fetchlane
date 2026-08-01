import {
  Component,
  createRef,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { copyText } from "../lib/clipboard";
import { cn } from "../lib/cn";

const BUTTON =
  "min-h-10 cursor-pointer rounded-[7px] border border-border bg-panel px-[0.9rem] py-[0.55rem] text-[0.86rem] font-[650] text-text " +
  "enabled:hover:border-[color-mix(in_srgb,var(--accent)_52%,var(--border))] enabled:hover:bg-[color-mix(in_srgb,var(--accent)_8%,var(--panel))] " +
  "disabled:cursor-wait disabled:opacity-65 max-[420px]:w-full";
/** Diagnostics dump: a <dl> of labelled fields plus a scrollable stack trace. */
const DETAILS =
  "mt-[1.15rem] border-t border-border " +
  "[&>summary]:cursor-pointer [&>summary]:pt-[0.9rem] [&>summary]:text-[0.84rem] [&>summary]:font-[650] [&>summary]:text-muted " +
  "open:[&>summary]:text-text " +
  "[&_dl]:m-0 [&_dl]:mb-[0.85rem] [&_dl]:grid [&_dl]:gap-[0.55rem] " +
  "[&_dl>div]:grid [&_dl>div]:grid-cols-[5.5rem_minmax(0,1fr)] [&_dl>div]:gap-[0.65rem] " +
  "[&_dt]:text-[0.75rem] [&_dt]:font-[650] [&_dt]:text-muted " +
  "[&_dd]:m-0 [&_dd]:min-w-0 [&_dd]:font-mono [&_dd]:text-[0.76rem] [&_dd]:leading-[1.45] [&_dd]:[overflow-wrap:anywhere] " +
  "[&_pre]:m-0 [&_pre]:max-h-60 [&_pre]:overflow-auto [&_pre]:rounded-[7px] [&_pre]:border [&_pre]:border-border " +
  "[&_pre]:bg-input [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-[0.72rem] [&_pre]:leading-normal [&_pre]:whitespace-pre-wrap " +
  "[&_pre]:text-muted [&_pre]:[overflow-wrap:anywhere]";

export interface AppErrorBoundaryProps {
  children?: ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
  componentStack: string;
  copyStatus: "idle" | "copying" | "copied" | "failed";
}

const initialState: AppErrorBoundaryState = {
  error: null,
  componentStack: "",
  copyStatus: "idle",
};

function getUserAgent(): string {
  if (typeof navigator === "undefined") return "Unavailable";
  return navigator.userAgent || "Unavailable";
}

export default class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = initialState;

  private readonly headingRef = createRef<HTMLHeadingElement>();

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    this.setState({ componentStack: errorInfo.componentStack ?? "" });
    this.headingRef.current?.focus();
    console.error("Fetchlane renderer error:", error, errorInfo);
  }

  private getDiagnostics(): string {
    const { error, componentStack } = this.state;
    const errorName = error?.name || "Error";
    const errorMessage = error?.message || "No message provided";
    const errorStack = error?.stack || "Unavailable";

    return [
      "Fetchlane renderer diagnostics",
      "",
      `Error: ${errorName}: ${errorMessage}`,
      "",
      "Stack:",
      errorStack,
      "",
      "Component stack:",
      componentStack || "Unavailable",
      "",
      `User agent: ${getUserAgent()}`,
    ].join("\n");
  }

  private reloadApp = () => {
    if (typeof window !== "undefined") window.location.reload();
  };

  private copyDiagnostics = async () => {
    this.setState({ copyStatus: "copying" });
    const copied = await copyText(this.getDiagnostics());
    this.setState({ copyStatus: copied ? "copied" : "failed" });
  };

  render() {
    const { children } = this.props;
    const { error, componentStack, copyStatus } = this.state;

    if (!error) return children;

    const errorName = error.name || "Error";
    const errorMessage = error.message || "No message provided";
    const copyMessage =
      copyStatus === "copying"
        ? "Copying diagnostics…"
        : copyStatus === "copied"
          ? "Diagnostics copied."
          : copyStatus === "failed"
            ? "Could not copy diagnostics. Select the details below to copy them manually."
            : "";

    return (
      <main
        className="grid min-h-screen place-items-center bg-bg p-[clamp(1.25rem,5vw,4rem)] text-text bg-[radial-gradient(circle_at_84%_14%,color-mix(in_srgb,var(--danger)_10%,transparent),transparent_31rem)] max-[420px]:p-3"
        aria-labelledby="app-error-boundary-title"
      >
        <section
          className={cn(
            "relative w-[min(100%,38rem)] overflow-hidden rounded-[14px] bg-panel p-[clamp(1.5rem,4vw,2.5rem)]",
            "border border-[color-mix(in_srgb,var(--danger)_42%,var(--border))]",
            "shadow-[0_1.25rem_3.5rem_color-mix(in_srgb,var(--text)_13%,transparent)]",
            // Danger rule across the top of the panel.
            "before:absolute before:inset-x-0 before:top-0 before:h-1 before:bg-danger before:content-['']",
            "max-[420px]:rounded-[10px]",
          )}
          role="alert"
          aria-atomic="true"
        >
          <div
            className="inline-flex items-center gap-2 text-[0.82rem] font-[750] tracking-[0.04em] text-muted"
            aria-label="Fetchlane"
          >
            <span
              className="inline-grid size-[1.65rem] place-items-center rounded-[0.45rem] bg-[color-mix(in_srgb,var(--accent)_15%,var(--panel))] text-[0.62rem] font-extrabold tracking-[0.02em] text-accent"
              aria-hidden="true"
            >
              FL
            </span>
            Fetchlane
          </div>

          <div
            className="mt-[1.8rem] mb-[1.15rem] size-11 rounded-full bg-danger shadow-[0_0_0_0.5rem_color-mix(in_srgb,var(--danger)_11%,transparent)]"
            aria-hidden="true"
          />

          <h1
            id="app-error-boundary-title"
            className="m-0 text-[clamp(1.45rem,3vw,2rem)] leading-[1.12] tracking-[-0.035em] focus:outline-2 focus:outline-offset-[0.28rem] focus:outline-accent"
            ref={this.headingRef}
            tabIndex={-1}
          >
            Fetchlane needs to restart
          </h1>
          <p className="mt-[0.7rem] max-w-[33rem] text-[0.95rem] leading-[1.55] text-muted">
            The app hit an unexpected problem while loading. Reload Fetchlane to
            continue.
          </p>

          <div className="mt-[1.6rem] flex flex-wrap gap-[0.55rem] max-[420px]:grid max-[420px]:grid-cols-1">
            <button
              className={cn(
                BUTTON,
                "border-[color-mix(in_srgb,var(--danger)_65%,var(--border))] bg-danger text-panel",
                "enabled:hover:border-danger enabled:hover:bg-[color-mix(in_srgb,var(--danger)_88%,var(--text))]",
              )}
              type="button"
              onClick={this.reloadApp}
            >
              Reload app
            </button>
            <button
              className={BUTTON}
              type="button"
              onClick={this.copyDiagnostics}
              disabled={copyStatus === "copying"}
            >
              {copyStatus === "copying" ? "Copying…" : "Copy diagnostics"}
            </button>
          </div>
          <p
            className="mt-[0.55rem] min-h-5 text-[0.78rem] leading-[1.4] text-muted"
            role="status"
            aria-live="polite"
          >
            {copyMessage}
          </p>

          <details className={DETAILS}>
            <summary>Technical details</summary>
            <div className="mt-[0.85rem]">
              <dl>
                <div>
                  <dt>Error</dt>
                  <dd>{errorName}</dd>
                </div>
                <div>
                  <dt>Message</dt>
                  <dd>{errorMessage}</dd>
                </div>
              </dl>
              <pre>{this.getDiagnostics()}</pre>
              {componentStack && (
                <span className="mt-[0.55rem] block text-[0.72rem] text-muted">
                  Component stack included above.
                </span>
              )}
            </div>
          </details>
        </section>
      </main>
    );
  }
}
