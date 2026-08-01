import type { ReactNode } from "react";

/** Queue workspace boundary. Shared controls are intentionally owned by App so
 * queue ordering, recovery, and modal handoff use one source of truth. */
export default function QueueView({ children }: { children: ReactNode }) {
  return <section className="mt-0" aria-label="Download queue">{children}</section>;
}
