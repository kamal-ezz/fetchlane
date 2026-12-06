import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="card"
      className={cn(
        "rounded-lg border border-border bg-panel text-text",
        className,
      )}
      {...props}
    />
  );
}
function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="card-content"
      className={cn("p-4 pt-0", className)}
      {...props}
    />
  );
}

export { Card, CardContent };
