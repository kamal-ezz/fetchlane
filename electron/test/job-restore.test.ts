import { describe, expect, it } from "vitest";
import {
  restorePersistedSpec,
  UNRESTORABLE_JOB_ERROR,
} from "../services/job-restore";

const validSpec = {
  url: "https://example.com/video",
  format: "bv*+ba/b",
  outputTemplate: "%(title)s.%(ext)s",
  outputDir: "/tmp/downloads",
  extraArgs: ["--merge-output-format", "mp4"],
  title: "Example video",
  playlistItems: null,
};

describe("restorePersistedSpec", () => {
  it("restores the resolved format and arguments from older jobs", () => {
    const restored = restorePersistedSpec(
      JSON.stringify({ ...validSpec, presetId: "best" }),
    );

    expect(restored.state).toBeNull();
    expect(restored.error).toBeNull();
    expect(restored.spec).toEqual(validSpec);
  });

  it.each([
    ["unparsable json", "{not json"],
    [
      "an argument that can execute commands",
      JSON.stringify({ ...validSpec, extraArgs: ["--exec", "rm -rf ~"] }),
    ],
    [
      "an argument that redirects output",
      JSON.stringify({ ...validSpec, extraArgs: ["-P", "/etc"] }),
    ],
    [
      "a non-http url",
      JSON.stringify({ ...validSpec, url: "file:///etc/passwd" }),
    ],
    [
      "a relative output directory",
      JSON.stringify({ ...validSpec, outputDir: "../elsewhere" }),
    ],
    [
      "an unknown field",
      JSON.stringify({ ...validSpec, cookiesFile: "/home/kamal/cookies.txt" }),
    ],
  ])("neutralizes %s", (_name, rawSpec) => {
    const restored = restorePersistedSpec(rawSpec);

    expect(restored.state).toBe("failed");
    expect(restored.error).toBe(UNRESTORABLE_JOB_ERROR);
    expect(restored.spec.extraArgs).toEqual([]);
    expect(restored.spec.url).toBe("");
    expect(restored.spec.outputDir).toBe("");
  });

  it("keeps a readable label for a rejected row", () => {
    expect(
      restorePersistedSpec(
        JSON.stringify({ ...validSpec, extraArgs: ["--exec", "touch /tmp/x"] }),
      ).spec.title,
    ).toBe("Example video");

    expect(
      restorePersistedSpec(
        JSON.stringify({
          ...validSpec,
          title: null,
          url: "file:///etc/passwd",
        }),
      ).spec.title,
    ).toBe("file:///etc/passwd");
  });
});
