import type { ReactNode } from "react";

export default function HistoryView({ children }: { children: ReactNode }) {
  return (
    <section className="mt-0" aria-label="Download history">
      {children}
    </section>
  );
}
