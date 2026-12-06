import type * as React from "react";
import { cn } from "@/lib/cn";
import { FIELD_CONTROL_CLASS } from "@/components/ui/input";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        FIELD_CONTROL_CLASS,
        "field-sizing-content min-h-16",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
