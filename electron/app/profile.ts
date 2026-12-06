import { existsSync } from "node:fs";
import * as path from "node:path";

export function profileDirectory(
  override: string,
  legacy: string,
  home: string,
): string {
  // Keep the database and its WAL, job logs, and single-instance lock together.
  if (override) return override;
  if (existsSync(path.join(legacy, "jobs.db"))) return legacy;
  return path.join(home, ".fetchlane");
}
