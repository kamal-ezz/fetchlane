import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-all outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive: "bg-destructive text-white hover:bg-destructive/90",
        outline: "border border-input bg-panel hover:bg-hover hover:text-text",
        secondary: "bg-hover text-text hover:bg-hover/80",
        ghost: "hover:bg-hover hover:text-text",
        link: "text-primary underline-offset-4 hover:underline",
        subtle:
          "cursor-pointer rounded-lg border border-transparent bg-transparent text-muted hover:bg-hover hover:text-text",
        chip: "cursor-pointer border border-border bg-transparent font-[650] text-muted hover:border-accent hover:text-accent",
        chipAccent:
          "cursor-pointer border border-edge-accent-strong bg-accent/12 font-[650] text-accent hover:border-accent",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-md px-3 text-xs",
        lg: "h-10 rounded-md px-6",
        icon: "size-9 p-0",
        toolbar: "min-h-[34px] px-[0.7rem] py-[0.35rem] text-[0.8rem]",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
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
