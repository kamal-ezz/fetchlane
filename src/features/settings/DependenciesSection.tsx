import { useState } from "react";
import { errorMessage } from "@/lib/errors";
import { useStore } from "@/stores/store";
import { runtime, refreshRuntime } from "@/stores/runtime";
import { Button } from "@/components/ui/button";

interface DependenciesSectionProps {
  missingOnly?: boolean;
}

export default function DependenciesSection({
  missingOnly = false,
}: DependenciesSectionProps) {
  const info = useStore(runtime);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await operation();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  const dependencies =
    info?.dependencies.filter(
      (dependency) => !missingOnly || dependency.status !== "ready",
    ) ?? [];

  return (
    <section className="grid gap-4" aria-label="Dependency setup">
      {!missingOnly && (
        <p className="m-0 text-muted">
          Required tools: yt-dlp with curl_cffi, FFmpeg, and Deno.
        </p>
      )}
      {dependencies.map((dependency) => (
        <div
          key={dependency.id}
          className="grid gap-1 rounded-lg border border-border p-3"
        >
          <strong>{dependency.name}</strong>
          {dependency.status === "ready" ? (
            <span className="break-all text-mini text-muted">
              {dependency.path} · {dependency.message}
            </span>
          ) : (
            <p className="m-0 text-mini">{dependency.message}</p>
          )}
        </div>
      ))}
      {error && (
        <p role="alert" className="m-0 text-danger">
          {error}
        </p>
      )}
      <Button
        variant="outline"
        disabled={busy}
        onClick={() => void run(refreshRuntime)}
      >
        {busy ? "Checking…" : "Check again"}
      </Button>
    </section>
  );
}
