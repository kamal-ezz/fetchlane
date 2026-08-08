import { Accordion as AccordionPrimitive } from "@base-ui/react/accordion";
import type { ComponentProps } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";

const Accordion = AccordionPrimitive.Root;

function AccordionItem({
  className,
  ...props
}: Omit<ComponentProps<typeof AccordionPrimitive.Item>, "className"> & {
  className?: string;
}) {
  return (
    <AccordionPrimitive.Item
      data-slot="accordion-item"
      className={cn("border-t border-border", className)}
      {...props}
    />
  );
}

function AccordionTrigger({
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof AccordionPrimitive.Trigger>, "className"> & {
  className?: string;
}) {
  return (
    <AccordionPrimitive.Header className="flex">
      <AccordionPrimitive.Trigger
        data-slot="accordion-trigger"
        className={cn(
          "inline-grid size-10 flex-none cursor-pointer place-items-center rounded-md text-muted outline-none transition-transform hover:text-text focus-visible:ring-2 focus-visible:ring-focus-ring data-[panel-open]:rotate-90",
          className,
        )}
        {...props}
      >
        {children ?? (
          <ChevronRight size={16} strokeWidth={1.8} aria-hidden="true" />
        )}
      </AccordionPrimitive.Trigger>
    </AccordionPrimitive.Header>
  );
}

function AccordionPanel({
  className,
  ...props
}: Omit<ComponentProps<typeof AccordionPrimitive.Panel>, "className"> & {
  className?: string;
}) {
  return (
    <AccordionPrimitive.Panel
      data-slot="accordion-panel"
      className={cn("overflow-hidden", className)}
      {...props}
    />
  );
}

export { Accordion, AccordionItem, AccordionPanel, AccordionTrigger };
