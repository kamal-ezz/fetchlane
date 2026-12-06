import { CircleCheck, LoaderCircle, Wrench } from "lucide-react";
import { useStore } from "zustand";
import { dependencyActions, repairTools, runtime } from "@/stores/runtime";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import DependencyCard from "./DependencyCard";

export default function DependenciesSection() {
  const info = useStore(runtime);
  const actions = useStore(dependencyActions);
  const canRepair =
    info && !info.ready && !info.setup.installing && actions.busy === null;

  return (
    <section
      className="grid gap-4"
      aria-label="Tools"
      aria-busy={actions.busy !== null || Boolean(info?.setup.installing)}
    >
      <p className="m-0 text-mini leading-relaxed text-muted">
        Fetchlane installs the tools it needs and checks for a new yt-dlp once a
        day, updating it while nothing is downloading. YouTube's JavaScript
        challenges run on Fetchlane's built-in Node.js.
      </p>
      {!info && (
        <p
          role="status"
          className="flex items-center gap-2 text-mini text-muted"
        >
          <LoaderCircle
            size={15}
            className="animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
          Checking tools…
        </p>
      )}
      {(actions.error ?? info?.setup.error) && (
        <Alert variant="danger">
          <AlertDescription className="break-words">
            {actions.error ?? info?.setup.error}
          </AlertDescription>
        </Alert>
      )}
      {actions.message && (
        <p
          role="status"
          className="m-0 flex items-center gap-2 text-mini text-ok"
        >
          <CircleCheck size={15} aria-hidden="true" />
          {actions.message}
        </p>
      )}
      {info && (
        <div className="grid gap-3">
          {info.dependencies.map((dependency) => (
            <DependencyCard
              key={dependency.id}
              dependency={dependency}
              setup={info.setup}
            />
          ))}
        </div>
      )}
      {canRepair && (
        <Button
          type="button"
          variant="outline"
          className="justify-self-start"
          onClick={() => void repairTools()}
        >
          <Wrench size={14} aria-hidden="true" />
          Repair tools
        </Button>
      )}
    </section>
  );
}
