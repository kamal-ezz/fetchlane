import type { ReactNode } from "react";

export default function QueueView({ children }: { children: ReactNode }) {
  return (
    <section className="mt-0" aria-label="Download queue">
      {children}
    </section>
  );
}
