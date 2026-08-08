import { describe, expect, it } from "vitest";
import { discardHlsDownload } from "../services/hls-download-file";

describe("HLS download files", () => {
  it("refuses to delete a work directory that is not bound to its job", async () => {
    await expect(
      discardHlsDownload({
        jobId: "00000000-0000-4000-8000-000000000001",
        sourceUrl: "https://media.example.com/master.m3u8",
        mediaUrl: "https://media.example.com/video.m3u8",
        outputPath: "/tmp/video.mp4",
        workDir: "/tmp/.video.mp4.00000000-0000-4000-8000-000000000002.hls",
        fingerprint: "abc123",
        completed: [],
        phase: "downloading",
      }),
    ).rejects.toThrow("Invalid HLS checkpoint work directory");
  });
});
