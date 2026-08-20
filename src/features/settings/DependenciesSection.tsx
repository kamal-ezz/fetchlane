import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { RuntimeInfo } from "@/lib/types";
import { errorMessage } from "@/lib/errors";

export default function DependenciesSection() {
  const [info, setInfo] = useState<RuntimeInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .runtimeInfo()
      .then(setInfo)
      .catch((cause) => setError(errorMessage(cause)));
  }, []);

  if (error) return <p className="m-0 text-danger">{error}</p>;
  if (!info) return <p className="m-0 text-muted">Loading dependencies…</p>;

  return (
    <section className="grid gap-4">
      <p className="m-0 text-muted">
        Release versions are pinned in the runtime manifest and updated with
        Fetchlane.
      </p>
      <div className="divide-y divide-border rounded-lg border border-border">
        {info.dependencies.map((dependency) => (
          <div
            key={dependency.id}
            className="flex items-center justify-between gap-4 px-4 py-3"
          >
            <span className="font-semibold">{dependency.name}</span>
            <span className="text-compact text-muted">
              {dependency.version ??
                (dependency.source === "system"
                  ? "Available on PATH"
                  : "Not installed")}{" "}
              · {dependency.source}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
