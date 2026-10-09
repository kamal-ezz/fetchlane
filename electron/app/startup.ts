interface StartupDependencies {
  dependenciesReady: Promise<boolean>;
  startManager: () => void;
  showSetup: () => void;
}

export async function startManagerAfterDependencies({
  dependenciesReady,
  startManager,
  showSetup,
}: StartupDependencies): Promise<void> {
  if (!(await dependenciesReady)) {
    showSetup();
    return;
  }
  startManager();
}
