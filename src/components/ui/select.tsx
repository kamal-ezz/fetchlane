import * as React from "react";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { cn } from "@/lib/cn";
import Icon from "@/components/Icon";

function Select<Value, Multiple extends boolean | undefined = false>(
  props: SelectPrimitive.Root.Props<Value, Multiple>,
) {
  return <SelectPrimitive.Root data-slot="select" {...props} />;
}

function SelectValue(
  props: React.ComponentProps<typeof SelectPrimitive.Value>,
) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

function SelectTrigger({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof SelectPrimitive.Trigger>, "className"> & {
  className?: string;
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(
        "flex h-10 w-full items-center justify-between gap-2 rounded-md border border-border bg-input px-3 py-2 text-left text-sm text-text outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger [&>[data-slot=select-value]]:truncate",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon>
        <Icon name="chevron-down" size={16} />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof SelectPrimitive.Popup>, "className"> & {
  className?: string;
}) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner sideOffset={6} align="start">
        <SelectPrimitive.Popup
          data-slot="select-content"
          className={cn(
            "z-[60] max-h-72 min-w-[var(--anchor-width)] overflow-auto rounded-md border border-border bg-panel p-1 text-text shadow-lg outline-none",
            className,
          )}
          {...props}
        >
          <SelectPrimitive.List>{children}</SelectPrimitive.List>
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

function SelectItem({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof SelectPrimitive.Item>, "className"> & {
  className?: string;
}) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "grid w-full cursor-default grid-cols-[1rem_minmax(0,1fr)] items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemIndicator className="text-accent">
        ✓
      </SelectPrimitive.ItemIndicator>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

/**
 * Adapter for legacy native-select call sites. It keeps the familiar option
 * markup while rendering the same Base UI Select underneath.
 */
function SimpleSelect({
  children,
  className,
  value,
  onChange,
  disabled,
  name,
  required,
  ref: _ref,
  ...triggerProps
}: Omit<React.ComponentProps<"select">, "onChange"> & {
  onChange?: React.ChangeEventHandler<HTMLSelectElement>;
}) {
  const trigger = triggerProps as unknown as Omit<
    React.ComponentProps<typeof SelectPrimitive.Trigger>,
    "className"
  >;
  const options = React.Children.toArray(children).filter(
    (child): child is React.ReactElement<
      React.OptionHTMLAttributes<HTMLOptionElement>
    > => React.isValidElement(child) && child.type === "option",
  );

  return (
    <Select
      value={String(value ?? "")}
      disabled={disabled}
      name={name}
      required={required}
      onValueChange={(next) => {
        onChange?.({ currentTarget: { value: String(next ?? "") } } as React.ChangeEvent<HTMLSelectElement>);
      }}
    >
      <SelectTrigger className={className} {...trigger}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem
            key={String(option.props.value ?? option.props.children)}
            value={String(option.props.value ?? "")}
            disabled={option.props.disabled}
          >
            {option.props.children}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SimpleSelect,
};
