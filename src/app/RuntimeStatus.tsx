import { useState } from "react";
import { useStore } from "zustand";
import {
  dependencyActions,
  repairTools,
  runtime,
  setupProgressLabel,
} from "@/stores/runtime";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export default function RuntimeStatus() {
  const info = useStore(runtime);
  const actions = useStore(dependencyActions);
  const [error, setError] = useState<string | null>(null);
  const [dismissedUpdate, setDismissedUpdate] = useState<string | null>(null);
  async function openFolder() {
    try {
      setError(await api.openDataFolder());
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }
  const broken =
    info?.dependencies.filter((tool) => tool.status !== "ready") ?? [];
  // Missing tools install on their own unless setup has already failed.
  const settingUp =
    !!info &&
    (info.setup.installing !== null ||
      (!info.setup.error && broken.some((tool) => tool.status === "missing")));
  return (
    <>
      {info && settingUp && (
        <Alert variant="warn" className="mb-4" role="status">
          <AlertTitle>
            {info.setup.updating ? "Updating yt-dlp" : "Setting up Fetchlane"}
          </AlertTitle>
          <AlertDescription>{setupProgressLabel(info.setup)}</AlertDescription>
          <AlertDescription>
            Probing and downloads wait until this finishes.
          </AlertDescription>
        </Alert>
      )}
      {info?.setup.updatedTo &&
        info.setup.updatedTo !== dismissedUpdate &&
        !settingUp && (
          <Alert variant="ok" layout="split" className="mb-4" role="status">
            <div className="grid min-w-0 gap-[0.2rem]">
              <AlertTitle>yt-dlp updated</AlertTitle>
              <AlertDescription>
                Fetchlane updated yt-dlp to {info.setup.updatedTo} to keep sites
                working.
              </AlertDescription>
            </div>
            <Button
              variant="outline"
              className="flex-none"
              onClick={() => setDismissedUpdate(info.setup.updatedTo)}
            >
              Dismiss
            </Button>
          </Alert>
        )}
      {info?.persistenceError && (
        <Alert variant="warn" className="mb-4">
          <AlertTitle>Changes are not being saved</AlertTitle>
          <AlertDescription>{info.persistenceError}</AlertDescription>
          <div className="mt-3 flex gap-2">
            <Button variant="outline" onClick={() => void openFolder()}>
              Open data folder
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                void api
                  .restartApp()
                  .catch((cause) => setError(errorMessage(cause)))
              }
            >
              Restart app
            </Button>
          </div>
          {error && <p role="alert">{error}</p>}
        </Alert>
      )}
      {info && !settingUp && broken.length > 0 && (
        <Alert variant="danger" layout="split" className="mb-4">
          <div className="grid min-w-0 gap-[0.2rem]">
            <AlertTitle>
              {info.setup.error
                ? "Fetchlane could not finish setting up"
                : "Downloads are on hold"}
            </AlertTitle>
            <AlertDescription className="break-words">
              {actions.error ??
                info.setup.error ??
                `${broken.map((tool) => tool.message).join(" ")} Repair downloads a fresh copy.`}
            </AlertDescription>
            {!actions.error &&
              !info.setup.error &&
              broken.some((tool) => tool.details) && (
                <details className="mt-1 text-mini text-muted">
                  <summary className="cursor-pointer">Details</summary>
                  {broken.map(
                    (tool) =>
                      tool.details && (
                        <p key={tool.id} className="mt-1 break-all">
                          {tool.name}: {tool.details}
                        </p>
                      ),
                  )}
                </details>
              )}
          </div>
          <Button
            variant="outline"
            className="flex-none"
            disabled={actions.busy !== null}
            onClick={() => void repairTools()}
          >
            {actions.busy === "repair"
              ? "Repairing…"
              : info.setup.error
                ? "Try again"
                : "Repair tools"}
          </Button>
        </Alert>
      )}
    </>
  );
}
