import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

function Pagination({ className, ...props }: ComponentProps<"nav">) {
  return (
    <nav
      role="navigation"
      aria-label="Pagination"
      className={cn("mx-auto flex w-full justify-center", className)}
      {...props}
    />
  );
}

function PaginationContent({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      className={cn("flex flex-row items-center gap-1", className)}
      {...props}
    />
  );
}

function PaginationItem(props: ComponentProps<"li">) {
  return <li {...props} />;
}

function PaginationLink({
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

function PaginationPrevious({ children = "Previous", ...props }: ComponentProps<"button">) {
  return (
    <PaginationLink className="w-auto gap-1 px-2" {...props}>
      <span aria-hidden="true">‹</span>
      {children}
    </PaginationLink>
  );
}

function PaginationNext({ children = "Next", ...props }: ComponentProps<"button">) {
  return (
    <PaginationLink className="w-auto gap-1 px-2" {...props}>
      {children}
      <span aria-hidden="true">›</span>
    </PaginationLink>
  );
}

function PaginationEllipsis({ children, ...props }: ComponentProps<"span"> & { children?: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-8 items-center justify-center text-muted"
      {...props}
    >
      {children ?? "…"}
    </span>
  );
}

export {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
};
