import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-compact font-medium whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default:
          "cursor-pointer border border-action bg-action text-accent-contrast enabled:hover:bg-action-hover enabled:active:bg-action/85 disabled:border-border disabled:bg-hover disabled:text-muted disabled:opacity-100",
        outline:
          "cursor-pointer border border-control-border bg-transparent text-text enabled:hover:bg-hover",
        ghost: "cursor-pointer hover:bg-hover hover:text-text",
        link: "text-primary underline-offset-4 hover:underline",
        subtle:
          "cursor-pointer border border-transparent bg-transparent text-muted hover:bg-hover hover:text-text",
        chip: "cursor-pointer border border-control-border bg-transparent text-muted enabled:hover:border-accent enabled:hover:text-accent",
        accent:
          "cursor-pointer border border-border bg-hover text-text enabled:hover:border-control-border",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-md px-3 text-mini",
        icon: "size-9 p-0",
        toolbar: "min-h-[34px] px-[0.7rem] py-[0.35rem] text-compact",
        cta: "min-h-11 px-5 py-2.5 font-medium",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

interface ButtonProps
  extends Omit<ComponentProps<typeof ButtonPrimitive>, "className">,
    VariantProps<typeof buttonVariants> {
  className?: string;
}

function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <ButtonPrimitive
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Button, buttonVariants };
