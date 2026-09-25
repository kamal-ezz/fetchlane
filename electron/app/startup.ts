interface StartupDependencies {
  dependenciesReady: Promise<boolean>;
  startManager: () => void;
  quit: () => void;
}

export async function startManagerAfterDependencies({
  dependenciesReady,
  startManager,
  quit,
}: StartupDependencies): Promise<void> {
  if (!(await dependenciesReady)) {
    quit();
    return;
  }
  startManager();
}
