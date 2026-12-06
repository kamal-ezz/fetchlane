import { ArrowUpCircle, LoaderCircle, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useStore } from "zustand";
import {
  checkForDependencyUpdates,
  dependencyActions,
  installDependencyUpdate,
} from "@/stores/runtime";

const spinner = (
  <LoaderCircle
    size={13}
    className="animate-spin motion-reduce:animate-none"
    aria-hidden="true"
  />
);

export default function YtdlpUpdate() {
  const { update, busy } = useStore(dependencyActions);
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border bg-hover/15 px-3 py-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy !== null}
        onClick={() => void checkForDependencyUpdates()}
      >
        {busy === "check-update" ? (
          spinner
        ) : (
          <RefreshCw size={13} aria-hidden="true" />
        )}
        {busy === "check-update"
          ? "Checking for updates…"
          : "Check for updates"}
      </Button>
      {update?.available && (
        <Button
          type="button"
          size="sm"
          className="text-accent-contrast"
          disabled={busy !== null}
          onClick={() => void installDependencyUpdate()}
        >
          {busy === "update" ? (
            spinner
          ) : (
            <ArrowUpCircle size={13} aria-hidden="true" />
          )}
          {busy === "update"
            ? "Updating yt-dlp…"
            : `Update to ${update.latestVersion}`}
        </Button>
      )}
      {update && !update.available && (
        <Badge variant="outline" className="border-edge-ok text-ok">
          Up to date
        </Badge>
      )}
    </div>
  );
}
