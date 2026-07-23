import {
  Component,
  createRef,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { copyText } from "../lib/clipboard";
import "./AppErrorBoundary.css";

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
      <main className="app-error-boundary" aria-labelledby="app-error-boundary-title">
        <section className="app-error-boundary__panel" role="alert" aria-atomic="true">
          <div className="app-error-boundary__brand" aria-label="Fetchlane">
            <span className="app-error-boundary__mark" aria-hidden="true">
              FL
            </span>
            Fetchlane
          </div>

          <div className="app-error-boundary__signal" aria-hidden="true" />

          <h1
            id="app-error-boundary-title"
            className="app-error-boundary__title"
            ref={this.headingRef}
            tabIndex={-1}
          >
            Fetchlane needs to restart
          </h1>
          <p className="app-error-boundary__message">
            The app hit an unexpected problem while loading. Reload Fetchlane to
            continue.
          </p>

          <div className="app-error-boundary__actions">
            <button
              className="app-error-boundary__reload"
              type="button"
              onClick={this.reloadApp}
            >
              Reload app
            </button>
            <button
              type="button"
              onClick={this.copyDiagnostics}
              disabled={copyStatus === "copying"}
            >
              {copyStatus === "copying" ? "Copying…" : "Copy diagnostics"}
            </button>
          </div>
          <p className="app-error-boundary__copy-status" role="status" aria-live="polite">
            {copyMessage}
          </p>

          <details className="app-error-boundary__details">
            <summary>Technical details</summary>
            <div className="app-error-boundary__details-content">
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
              {componentStack && <span className="app-error-boundary__component-note">Component stack included above.</span>}
            </div>
          </details>
        </section>
      </main>
    );
  }
}
