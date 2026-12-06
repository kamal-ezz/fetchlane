// Errors from the main process arrive as "Error invoking remote method
// 'probe-url': Error: …"; only the last part means anything to the user.
const IPC_PREFIX =
  /^(?:Error: )?Error invoking remote method '[^']+': (?:\w*Error: )?/;

export function errorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(IPC_PREFIX, "");
}

// Runs an action that reports a problem either by returning a message or by
// throwing, and returns that problem, or null if there was none.
export async function actionProblem(
  action: () => Promise<unknown>,
): Promise<string | null> {
  try {
    const result = await action();
    return typeof result === "string" && result ? result : null;
  } catch (error) {
    return errorMessage(error);
  }
}
