import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import { profileDirectory } from "../app/profile";

it("keeps a previous Fetchlane profile and honors an explicit profile directory", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "fetchlane-profile-"));
  try {
    const legacy = path.join(home, "config", "Fetchlane");
    const override = path.join(home, "test-profile");
    await mkdir(legacy, { recursive: true });
    expect(profileDirectory("", legacy, home)).toBe(
      path.join(home, ".fetchlane"),
    );

    await writeFile(path.join(legacy, "jobs.db"), "legacy queue and settings");
    expect(profileDirectory("", legacy, home)).toBe(legacy);
    expect(profileDirectory(override, legacy, home)).toBe(override);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
