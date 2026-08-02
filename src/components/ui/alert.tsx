import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

const alertVariants = cva(
  "grid min-w-0 gap-[0.2rem] rounded-lg border px-[0.85rem] py-3 text-[0.86rem]",
  {
    variants: {
      variant: {
        danger: "border-edge-danger bg-danger/8 text-text",
        warn: "border-edge-warn bg-warn/9 text-text",
        info: "border-edge-accent bg-accent/10 text-text",
      },
      layout: {
        stacked: "",
        split:
          "flex items-center justify-between gap-4 max-sm:flex-col max-sm:items-stretch",
      },
    },
    defaultVariants: { variant: "danger", layout: "stacked" },
  },
);

function Alert({
  className,
  variant,
  layout,
  role = "alert",
  ...props
}: ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      role={role}
      className={cn(alertVariants({ variant, layout }), className)}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: ComponentProps<"strong">) {
  return (
    <strong
      data-slot="alert-title"
      className={cn("font-[650]", className)}
      {...props}
    />
  );
}

function AlertDescription({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="alert-description"
      className={cn("min-w-0 text-[0.8rem] text-muted", className)}
      {...props}
    />
  );
}

export { Alert, AlertDescription, AlertTitle, alertVariants };
