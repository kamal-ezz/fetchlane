import type { ReactNode } from "react";

/** History workspace boundary; filtering and job actions remain coordinated by App. */
export default function HistoryView({ children }: { children: ReactNode }) {
  return <section className="mt-0" aria-label="Download history">{children}</section>;
}
