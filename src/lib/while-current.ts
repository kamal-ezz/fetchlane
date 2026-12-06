// Hands a request's result to `apply`, or its error to `fail`, only until the
// returned cleanup runs. Return it from an effect so a slow response from an
// earlier render cannot overwrite a newer one.
export function whileCurrent<T>(
  request: Promise<T>,
  apply: (value: T) => void,
  fail: (error: unknown) => void = () => undefined,
): () => void {
  let current = true;
  request.then(
    (value) => {
      if (current) apply(value);
    },
    (error: unknown) => {
      if (current) fail(error);
    },
  );
  return () => {
    current = false;
  };
}
