import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export const FIELD_CONTROL_CLASS =
  "flex w-full rounded-md border border-control-border bg-input px-3 py-2 text-compact text-text outline-none transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none placeholder:text-muted enabled:hover:border-accent focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger";

const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(({ className, type, ...props }, ref) => (
  <input
    type={type}
    className={cn(FIELD_CONTROL_CLASS, "h-10", className)}
    ref={ref}
    {...props}
  />
));
Input.displayName = "Input";

export { Input };
