import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { isTerminal, type Job } from "@/lib/types";
import { removeJob } from "@/stores/jobs";

export type BulkAction = "retry" | "cancel" | "remove";
export function eligibleForBulkAction(job: Job, action: BulkAction): boolean {
  if (action === "retry") return job.state === "failed" && !!job.spec.url;
  if (action === "cancel") return !isTerminal(job.state);
  return isTerminal(job.state);
}

// Applies the action to one job and returns why it failed, or null.
async function applyBulkAction(
  job: Job,
  action: BulkAction,
): Promise<string | null> {
  try {
    await (action === "remove" ? removeJob(job.id) : api[action](job.id));
    return null;
  } catch (error) {
    return `${job.spec.title || job.spec.url}: ${errorMessage(error)}`;
  }
}

// Applies the action to each job in turn. Sequential requests bound IPC work
// and keep a result for every item.
async function applyToEach(
  targets: readonly Job[],
  action: BulkAction,
): Promise<{ succeeded: Set<string>; failures: string[] }> {
  const results: Array<{ id: string; failure: string | null }> = [];
  for (const job of targets)
    results.push({ id: job.id, failure: await applyBulkAction(job, action) });
  return {
    succeeded: new Set(
      results.filter(({ failure }) => failure === null).map(({ id }) => id),
    ),
    failures: results.flatMap(({ failure }) => failure ?? []),
  };
}

function toggled(
  current: ReadonlySet<string>,
  id: string,
  checked: boolean,
): Set<string> {
  if (checked) return new Set(current).add(id);
  const next = new Set(current);
  next.delete(id);
  return next;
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
    setSelected((current) => toggled(current, id, checked));
  async function run(action: BulkAction) {
    if (running.current) return;
    const targets = selectedJobs.filter((job) =>
      eligibleForBulkAction(job, action),
    );
    if (!targets.length) return;
    running.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const { succeeded, failures } = await applyToEach(targets, action);
      setSelected(
        (current) => new Set([...current].filter((id) => !succeeded.has(id))),
      );
      const failed = failures.length
        ? ` ${failures.length} failed. ${failures[0]}`
        : "";
      setMessage(
        `${succeeded.size} of ${targets.length} downloads updated.${failed}`,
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
    shownCount: visible.length,
    clear: () => setSelected(new Set()),
    selectAll: () => setSelected(new Set(visible.map((job) => job.id))),
  };
}
