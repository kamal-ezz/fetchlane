import { useState } from "react";
import { reorderJobs } from "@/stores/jobs";
import { errorMessage } from "@/lib/format";
import type { Job } from "@/lib/types";

export interface QueueReorder {
  draggingJobId: string | null;
  announcement: string;
  startDrag: (id: string) => void;
  endDrag: () => void;
  dropOn: (targetId: string) => void;
  move: (id: string, direction: -1 | 1) => void;
  canMoveUp: (id: string) => boolean;
  canMoveDown: (id: string) => boolean;
}

export function useQueueReorder(
  queuedIds: readonly string[],
  jobMap: ReadonlyMap<string, Job>,
  onError: (message: string | null) => void,
): QueueReorder {
  const [draggingJobId, setDraggingJobId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  async function apply(ids: string[], movedId: string): Promise<void> {
    onError(null);
    try {
      const authoritative = await reorderJobs(ids);
      const position = authoritative.indexOf(movedId);
      if (position < 0) return;
      const moved = jobMap.get(movedId);
      setAnnouncement(
        `Moved ${moved?.spec.title ?? "download"} to position ${position + 1} of ${authoritative.length}.`,
      );
    } catch (error) {
      onError(errorMessage(error));
    }
  }

  return {
    draggingJobId,
    announcement,
    startDrag: setDraggingJobId,
    endDrag: () => setDraggingJobId(null),
    canMoveUp: (id) => queuedIds.indexOf(id) > 0,
    canMoveDown: (id) => {
      const index = queuedIds.indexOf(id);
      return index >= 0 && index < queuedIds.length - 1;
    },
    move: (id, direction) => {
      const index = queuedIds.indexOf(id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= queuedIds.length) return;
      const next = [...queuedIds];
      [next[index], next[target]] = [next[target]!, next[index]!];
      void apply(next, id);
    },
    dropOn: (targetId) => {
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
