import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { isTerminal, type Job } from "@/lib/types";
import { removeJob } from "@/stores/jobs";

export type BulkAction = "retry" | "cancel" | "remove";
export function eligibleForBulkAction(job: Job, action: BulkAction): boolean {
  if (action === "retry") return job.state === "failed";
  if (action === "cancel") return !isTerminal(job.state);
  return isTerminal(job.state);
}

export function useBulkActions(visible: readonly Job[]) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [message, setMessage] = useState<string | null>(null);
  const selectedJobs = visible.filter((job) => selected.has(job.id));
  const count = (action: BulkAction) =>
    selectedJobs.filter((job) => eligibleForBulkAction(job, action)).length;
  const toggle = (id: string, checked: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  async function run(action: BulkAction) {
    if (running.current) return;
    const targets = selectedJobs.filter((job) =>
      eligibleForBulkAction(job, action),
    );
    if (!targets.length) return;
    running.current = true;
    setBusy(true);
    setMessage(null);
    const succeeded = new Set<string>();
    const failures: string[] = [];
    try {
      // Sequential requests bound IPC work and retain a result for every item.
      for (const job of targets) {
        try {
          if (action === "remove") await removeJob(job.id);
          else await api[action](job.id);
          succeeded.add(job.id);
        } catch (error) {
          failures.push(
            `${job.spec.title || job.spec.url}: ${errorMessage(error)}`,
          );
        }
      }
      setSelected(
        (current) => new Set([...current].filter((id) => !succeeded.has(id))),
      );
      setMessage(
        `${succeeded.size} of ${targets.length} downloads updated.${failures.length ? ` ${failures.length} failed. ${failures[0]}` : ""}`,
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return {
    selected,
    selectedJobs,
    busy,
    message,
    count,
    toggle,
    run,
    clear: () => setSelected(new Set()),
    selectAll: () => setSelected(new Set(visible.map((job) => job.id))),
  };
}
