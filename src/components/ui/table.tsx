import type { HTMLAttributes, TdHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

function TableRow({
  className,
  ...props
}: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b border-border transition-colors hover:bg-hover/25",
        className,
      )}
      {...props}
    />
  );
}
function TableCell({
  className,
  ...props
}: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      data-slot="table-cell"
      className={cn("p-0 align-middle", className)}
      {...props}
    />
  );
}

export { TableCell, TableRow };
