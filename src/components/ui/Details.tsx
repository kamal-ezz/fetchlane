type DetailsProps = {
  errorName: string;
  errorMessage: string;
  componentStack?: string;
  getDiagnostics?: () => string;
};

export default function Details({
  errorName,
  errorMessage,
  componentStack,
  getDiagnostics,
}: DetailsProps) {
  return (
    <details className="group mt-[1.15rem] border-t border-border">
      <summary className="cursor-pointer pt-[0.9rem] text-compact font-semibold text-muted group-open:text-text">
        Technical details
      </summary>
      <div className="mt-[0.85rem]">
        <dl className="m-0 mb-[0.85rem] grid gap-[0.55rem]">
          <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-[0.65rem]">
            <dt className="text-mini font-semibold text-muted">Error</dt>
            <dd className="m-0 min-w-0 font-mono text-mini leading-[1.45] [overflow-wrap:anywhere]">
              {errorName}
            </dd>
          </div>
          <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-[0.65rem]">
            <dt className="text-mini font-semibold text-muted">Message</dt>
            <dd className="m-0 min-w-0 font-mono text-mini leading-[1.45] [overflow-wrap:anywhere]">
              {errorMessage}
            </dd>
          </div>
        </dl>
        <pre className="m-0 max-h-60 overflow-auto rounded-[7px] border border-border bg-input p-3 font-mono text-mini leading-normal whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">
          {getDiagnostics ? getDiagnostics() : null}
        </pre>
        {componentStack && (
          <span className="mt-[0.55rem] block text-mini text-muted">
            Component stack included above.
          </span>
        )}
      </div>
    </details>
  );
}
