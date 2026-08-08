import type { ComponentProps } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/cn";

export default function SettingsField({
  className,
  ...props
}: ComponentProps<typeof Label>) {
  return <Label className={cn("grid gap-[0.35rem]", className)} {...props} />;
}
