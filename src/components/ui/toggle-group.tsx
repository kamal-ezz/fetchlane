import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group";
import type { ComponentProps } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/cn";

function ToggleGroup<Value extends string>({
  className,
  ...props
}: ToggleGroupPrimitive.Props<Value>) {
  return (
    <ToggleGroupPrimitive
      data-slot="toggle-group"
      className={cn("flex flex-wrap items-center gap-1", className)}
      {...props}
    />
  );
}

function ToggleGroupItem<Value extends string>({
  className,
  ...props
}: ComponentProps<typeof TogglePrimitive<Value>>) {
  return (
    <TogglePrimitive
      data-slot="toggle-group-item"
      className={cn(
        buttonVariants({ variant: "subtle", size: "toolbar" }),
        "data-[pressed]:bg-accent/12 data-[pressed]:text-accent",
        className,
      )}
      {...props}
    />
  );
}

export { ToggleGroup, ToggleGroupItem };
