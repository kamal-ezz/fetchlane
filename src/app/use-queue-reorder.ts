import { useState } from "react";
import { reorderJobs } from "@/stores/jobs";
import { errorMessage } from "@/lib/errors";
import type { Job } from "@/lib/types";

export type QueueReorder = ReturnType<typeof useQueueReorder>;

export function useQueueReorder(
  queuedIds: readonly string[],
  jobMap: ReadonlyMap<string, Job>,
  onError: (message: string | null) => void,
) {
  const [draggingJobId, setDraggingJobId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  async function apply(ids: string[], movedId: string): Promise<void> {
    onError(null);
    let authoritative: string[];
    try {
      authoritative = await reorderJobs(ids);
    } catch (error) {
      onError(errorMessage(error));
      return;
    }
    const position = authoritative.indexOf(movedId);
    if (position < 0) return;
    const moved = jobMap.get(movedId);
    setAnnouncement(
      `Moved ${moved?.spec.title ?? "download"} to position ${position + 1} of ${authoritative.length}.`,
    );
  }

  return {
    draggingJobId,
    announcement,
    startDrag: setDraggingJobId,
    endDrag: () => setDraggingJobId(null),
    canMoveUp: (id: string) => queuedIds.indexOf(id) > 0,
    canMoveDown: (id: string) => {
      const index = queuedIds.indexOf(id);
      return index >= 0 && index < queuedIds.length - 1;
    },
    move: (id: string, direction: -1 | 1) => {
      const index = queuedIds.indexOf(id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= queuedIds.length) return;
      const next = [...queuedIds];
      [next[index], next[target]] = [next[target]!, next[index]!];
      void apply(next, id);
    },
    dropOn: (targetId: string) => {
      if (!draggingJobId || draggingJobId === targetId) return;
      const movedId = draggingJobId;
      const next = queuedIds.filter((id) => id !== movedId);
      const targetIndex = next.indexOf(targetId);
      if (targetIndex < 0) return;
      next.splice(targetIndex, 0, movedId);
      setDraggingJobId(null);
      void apply(next, movedId);
    },
  };
}
