import { Download, FileVideo, LoaderCircle } from "lucide-react";
import type { RuntimeDependencyInfo, ToolSetup } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import { setupProgressLabel } from "@/stores/runtime";
import YtdlpUpdate from "./YtdlpUpdate";

const TOOLS = {
  ytDlp: {
    description: "Finds and downloads media from websites.",
    icon: Download,
  },
  ffmpeg: {
    description:
      "Merges video and audio, converts formats, and processes subtitles.",
    icon: FileVideo,
  },
};

export default function DependencyCard({
  dependency,
  setup,
}: {
  dependency: RuntimeDependencyInfo;
  setup: ToolSetup;
}) {
  const { description, icon: Icon } = TOOLS[dependency.id];
  const installing = setup.installing === dependency.id;
  const ready = dependency.status === "ready" && !installing;
  return (
    <article
      aria-label={`${dependency.name} tool`}
      className={cn(
        "min-w-0 overflow-hidden rounded-lg border bg-panel/30",
        ready || installing ? "border-border" : "border-edge-warn",
      )}
    >
      <div className="flex items-start gap-3 p-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-hover/45 text-muted">
          <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
        </span>
        <div className="grid min-w-0 flex-1 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 text-body font-semibold">{dependency.name}</h3>
            <Badge
              variant="outline"
              className={
                ready
                  ? "border-edge-ok bg-ok/8 text-ok"
                  : installing
                    ? "text-muted"
                    : "border-edge-warn bg-warn/8 text-warn"
              }
            >
              {ready
                ? "Ready"
                : installing
                  ? "Installing"
                  : dependency.status === "missing"
                    ? "Not installed"
                    : "Needs repair"}
            </Badge>
            {dependency.version && (
              <span className="min-w-0 break-all font-mono text-mini text-muted">
                <span className="sr-only">Installed version </span>
                {dependency.version}
              </span>
            )}
          </div>
          <p
            className={cn(
              "m-0 break-words text-mini leading-relaxed",
              ready || installing ? "text-muted" : "text-warn",
            )}
          >
            {installing ? (
              <span className="flex items-center gap-2" role="status">
                <LoaderCircle
                  size={13}
                  className="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                {setupProgressLabel(setup)}
              </span>
            ) : ready ? (
              description
            ) : (
              dependency.message
            )}
          </p>
        </div>
      </div>
      {dependency.id === "ytDlp" && ready && <YtdlpUpdate />}
    </article>
  );
}
