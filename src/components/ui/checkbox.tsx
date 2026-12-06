import type * as React from "react";
import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { cn } from "@/lib/cn";

function Checkbox({
  className,
  indeterminate,
  ...props
}: Omit<React.ComponentProps<typeof CheckboxPrimitive.Root>, "className"> & {
  className?: string;
}) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "relative inline-grid size-4 shrink-0 place-items-center rounded-[3px] border border-control-border bg-input text-accent-contrast outline-none transition-colors before:absolute before:-inset-[5px] focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50 data-[checked]:border-selection data-[checked]:bg-selection data-[indeterminate]:border-selection data-[indeterminate]:bg-selection",
        className,
      )}
      indeterminate={indeterminate}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="text-micro leading-none"
      >
        <span aria-hidden="true">{indeterminate ? "–" : "✓"}</span>
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
