import { Progress as ProgressPrimitive } from "@base-ui/react/progress";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

function Progress({
  className,
  indicatorClassName,
  value,
  ...props
}: Omit<ComponentProps<typeof ProgressPrimitive.Root>, "className"> & {
  className?: string;
  indicatorClassName?: string;
}) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn(
        "relative h-2 w-full overflow-hidden rounded-full bg-primary/20",
        className,
      )}
      value={value}
      {...props}
    >
      <ProgressPrimitive.Track data-slot="progress-track" className="size-full">
        <ProgressPrimitive.Indicator
          data-slot="progress-indicator"
          className={cn(
            "size-full flex-1 bg-primary transition-transform",
            indicatorClassName,
          )}
          style={
            value == null
              ? undefined
              : { transform: `translateX(-${100 - value}%)` }
          }
        />
      </ProgressPrimitive.Track>
    </ProgressPrimitive.Root>
  );
}

export { Progress };
