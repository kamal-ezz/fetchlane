import { cn } from "@/lib/cn";

const MAX_SEGMENTS = 48;

interface FragmentProgressProps {
  count: number;
  index: number;
  label: string;
  complete: boolean;
}

export default function FragmentProgress({
  count,
  index,
  label,
  complete,
}: FragmentProgressProps) {
  const segmentCount = Math.min(count, MAX_SEGMENTS);
  const completedFragments = complete ? count : Math.max(0, index - 1);
  const completedSegments = Math.floor(
    (completedFragments / count) * segmentCount,
  );
  const activeSegment = Math.min(
    segmentCount - 1,
    Math.floor(((index - 1) / count) * segmentCount),
  );
  const segments = Array.from(
    { length: segmentCount },
    (_, position) => `fragment-segment-${position + 1}`,
  );

  return (
    <div
      className="grid h-1 gap-px overflow-hidden rounded-full"
      style={{ gridTemplateColumns: `repeat(${segmentCount}, minmax(0, 1fr))` }}
      role="progressbar"
      aria-label={label}
      aria-valuemin={1}
      aria-valuemax={count}
      aria-valuenow={complete ? count : index}
    >
      {segments.map((segmentId, segment) => (
        <span
          key={segmentId}
          className={cn(
            "bg-hover",
            segment < completedSegments && "bg-[var(--progress-color)]",
            !complete &&
              segment === activeSegment &&
              "animate-processing-pulse bg-[var(--progress-color)] motion-reduce:animate-none",
          )}
        />
      ))}
    </div>
  );
}
