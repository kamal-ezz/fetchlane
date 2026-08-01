import * as React from "react";
import { cn } from "@/lib/cn";

// Installed from shadcn's canonical Textarea source; tokens match Fetchlane.
function Textarea({
  className,
  ...props
}: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
    className={cn(
      "flex field-sizing-content min-h-16 w-full rounded-md border border-border bg-input px-3 py-2 text-sm text-text outline-none placeholder:text-muted focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger",
      className,
    )}
    {...props}
    />
  );
}

export { Textarea };
