import { Loader2 } from "lucide-react";

export default function Spinner() {
  return (
    <Loader2
      className="size-3.5 flex-none animate-spin text-accent motion-reduce:animate-none"
      aria-hidden="true"
    />
  );
}
