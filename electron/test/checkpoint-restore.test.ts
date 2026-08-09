import { describe, expect, it } from "vitest";
import {
  restoreDirectDownloadCheckpoint,
  restoreHlsDownloadCheckpoint,
} from "../services/db";

const jobId = "00000000-0000-4000-8000-000000000001";

describe("checkpoint restoration", () => {
  it("ignores malformed direct-download parts", () => {
    expect(
      restoreDirectDownloadCheckpoint(jobId, {
        url: "https://cdn.example.com/video.mp4",
        temp_path: `/tmp/.video.mp4.${jobId}.part`,
        output_path: "/tmp/video.mp4",
        etag: null,
        last_modified: null,
        total_bytes: 100,
        parts: "not-json",
        phase: "downloading",
      }),
    ).toBeNull();
  });

  it("ignores malformed HLS completion data", () => {
    expect(
      restoreHlsDownloadCheckpoint(jobId, {
        source_url: "https://cdn.example.com/master.m3u8",
        media_url: "https://cdn.example.com/media.m3u8",
        output_path: "/tmp/video.mp4",
        work_dir: `/tmp/.video.${jobId}.hls`,
        fingerprint: "a".repeat(64),
        completed: '{"segment":"one"}',
        phase: "downloading",
      }),
    ).toBeNull();
  });
});
