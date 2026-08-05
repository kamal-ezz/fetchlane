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
    <details className="group mt-4 border-t border-border">
      <summary className="cursor-pointer pt-3.5 text-compact font-semibold text-muted group-open:text-text">
        Technical details
      </summary>
      <div className="mt-3">
        <dl className="m-0 mb-3 grid gap-2">
          <div className="grid grid-cols-[5.5rem_1fr] gap-2.5">
            <dt className="text-mini font-semibold text-muted">Error</dt>
            <dd className="m-0 min-w-0 font-mono text-mini leading-relaxed break-words">
              {errorName}
            </dd>
          </div>
          <div className="grid grid-cols-[5.5rem_1fr] gap-2.5">
            <dt className="text-mini font-semibold text-muted">Message</dt>
            <dd className="m-0 min-w-0 font-mono text-mini leading-relaxed break-words">
              {errorMessage}
            </dd>
          </div>
        </dl>
        <pre className="m-0 max-h-60 overflow-auto rounded-md border border-border bg-input p-3 font-mono text-mini leading-normal whitespace-pre-wrap text-muted break-words">
          {getDiagnostics ? getDiagnostics() : null}
        </pre>
        {componentStack && (
          <span className="mt-2 block text-mini text-muted">
            Component stack included above.
          </span>
        )}
      </div>
    </details>
  );
}
