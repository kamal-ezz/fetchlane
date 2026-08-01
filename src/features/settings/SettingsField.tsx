import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export default function SettingsField({
  className,
  ...props
}: ComponentProps<"label">) {
  return <label className={cn("grid gap-[0.35rem]", className)} {...props} />;
}
