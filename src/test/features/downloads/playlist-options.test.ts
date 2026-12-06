import { describe, expect, it } from "vitest";
import {
  createPlaylistChoice,
  normalizeDownloadQuality,
  playlistOutputTemplate,
  resolveDownloadQuality,
  resolvePlaylistRule,
} from "@/features/downloads/playlist-options";

describe("playlist options", () => {
  it("keeps audio types and quality synchronized", () => {
    expect(
      normalizeDownloadQuality({
        ...createPlaylistChoice(),
        type: "mp3",
      }).quality,
    ).toBe("audio");
    expect(
      normalizeDownloadQuality({
        ...createPlaylistChoice(),
        type: "mp4",
        quality: "audio",
      }).quality,
    ).toBe("1080");
  });

  it("builds capped format rules", () => {
    expect(
      resolvePlaylistRule({
        ...createPlaylistChoice(),
        quality: "720",
        type: "mp4",
      }),
    ).toMatchObject({
      format:
        "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/best[height<=720]/best",
      extraArgs: ["--merge-output-format", "mp4", "--recode-video", "mp4"],
    });
  });

  it("converts video fallbacks to WebM and keeps the source type unchanged", () => {
    expect(
      resolveDownloadQuality({ quality: "best", type: "webm" }).extraArgs,
    ).toEqual(["--merge-output-format", "webm", "--recode-video", "webm"]);
    expect(
      resolveDownloadQuality({ quality: "best", type: "source" }).extraArgs,
    ).toEqual([]);
  });

  it("sanitizes playlist folders and inserts padded indexes", () => {
    expect(
      playlistOutputTemplate({
        requestedTemplate: "{index} - %(title)s.%(ext)s",
        folderName: "A/B",
        useSubfolder: true,
        index: 2,
        total: 12,
      }),
    ).toBe("A-B/03 - %(title)s.%(ext)s");
  });
});
