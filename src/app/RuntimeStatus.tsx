import { useState } from "react";
import { useStore } from "@/stores/store";
import { runtime } from "@/stores/runtime";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import DependenciesSection from "@/features/settings/DependenciesSection";

export default function RuntimeStatus() {
  const info = useStore(runtime);
  const [error, setError] = useState<string | null>(null);
  async function openFolder() {
    try {
      setError((await api.openDataFolder()) || null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }
  return (
    <>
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
      {info && !info.ready && (
        <Alert variant="warn" className="mb-4">
          <AlertTitle>Finish setting up Fetchlane</AlertTitle>
          <AlertDescription className="mb-3">
            Install the missing tools to resume your queue.
          </AlertDescription>
          <DependenciesSection missingOnly />
        </Alert>
      )}
    </>
  );
}
