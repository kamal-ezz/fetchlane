import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export function PaginationLink({
  className,
  isActive,
  ...props
}: ComponentProps<"button"> & { isActive?: boolean }) {
  return (
    <button
      type="button"
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "inline-flex size-8 items-center justify-center rounded-md text-compact transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-50",
        isActive
          ? "bg-hover font-medium text-text"
          : "text-muted hover:bg-hover hover:text-text",
        className,
      )}
      {...props}
    />
  );
}
