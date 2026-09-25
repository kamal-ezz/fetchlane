import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { JobLogFiles } from "../services/job-log";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function tempDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fetchlane-logs-"));
  directories.push(directory);
  return path.join(directory, "jobs");
}

describe("JobLogFiles", () => {
  it("appends timestamped lines across runs", async () => {
    const logs = new JobLogFiles(tempDirectory());
    logs.append("job-1", "first run", new Date(2026, 8, 25, 0, 8, 1, 5));
    await logs.close("job-1");
    logs.append("job-1", "second run", new Date(2026, 8, 25, 0, 9, 0, 0));
    await logs.close("job-1");

    expect(fs.readFileSync(logs.pathFor("job-1"), "utf8")).toBe(
      "2026-09-25 00:08:01.005 first run\n2026-09-25 00:09:00.000 second run\n",
    );
  });

  it("stops at the size limit with a marker", async () => {
    const logs = new JobLogFiles(tempDirectory(), 120);
    for (let i = 0; i < 10; i++) logs.append("job-1", `line ${i}`);
    await logs.close("job-1");

    const content = fs.readFileSync(logs.pathFor("job-1"), "utf8");
    expect(content).toContain("line 0");
    expect(content).not.toContain("line 9");
    expect(content).toContain("log size limit reached");
  });

  it("removes a job's log", async () => {
    const logs = new JobLogFiles(tempDirectory());
    logs.append("job-1", "line");
    await logs.close("job-1");

    logs.remove("job-1");

    expect(logs.existingPath("job-1")).toBeNull();
  });

  it("rejects ids that could escape the log directory", () => {
    const logs = new JobLogFiles(tempDirectory());
    expect(() => logs.pathFor("../settings")).toThrow("Invalid job id");
  });
});
