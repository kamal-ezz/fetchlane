import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProbeView from "@/features/downloads/ProbeView";
import type { ExtractionResult, ProbeFormat } from "@/lib/types";
import { enqueueJob } from "@/stores/downloads";
import { settings } from "@/stores/settings";

vi.mock("@/stores/downloads", () => ({
  enqueueJob: vi.fn(async () => "job-1"),
  enqueueJobs: vi.fn(async () => []),
}));

const original = settings.getState();
const stream = (patch: Partial<ProbeFormat>): ProbeFormat => ({
  formatId: "x",
  ext: "mp4",
  resolution: "1280x720",
  fps: 30,
  vcodec: "avc1",
  acodec: "none",
  filesize: 300 * 1024 * 1024,
  filesizeApprox: null,
  tbr: null,
  abr: null,
  note: null,
  protocol: "https",
  ...patch,
});
const probe: ExtractionResult = {
  requestedUrl: "https://example.com/watch/1",
  capability: { kind: "supported", reason: null },
  warnings: [],
  probe: {
    kind: "video",
    title: "A video",
    uploader: null,
    duration: 60,
    thumbnail: null,
    originalUrl: "https://example.com/watch/1",
    entries: [],
    formats: [
      stream({ formatId: "136" }),
      stream({
        formatId: "140",
        ext: "m4a",
        resolution: null,
        vcodec: "none",
        acodec: "mp4a",
        filesize: 20 * 1024 * 1024,
      }),
    ],
  },
};

beforeEach(() => {
  settings.replace({
    ...original,
    outputDir: "/tmp/downloads",
    downloadQuality: { quality: "720", type: "mp4" },
  });
  vi.mocked(enqueueJob).mockClear();
});
afterEach(() => settings.replace(original));

it("shows the reported request failure with its specific recovery advice", () => {
  const capability = {
    kind: "blocked" as const,
    title: "Too many requests (HTTP 429)",
    reason:
      "Pause other downloads from this site and wait before you try again.",
  };
  render(
    <ProbeView
      probe={{ ...probe, probe: null, capability }}
      onClear={() => {}}
    />,
  );
  expect(screen.getByText(capability.title)).toBeTruthy();
  expect(screen.getByText(capability.reason)).toBeTruthy();
  expect(screen.queryByText(/Access blocked|check your proxy/i)).toBeNull();
});

describe("single video download", () => {
  it("downloads with the remembered quality and keeps the size estimate advisory", async () => {
    render(<ProbeView probe={probe} onClear={() => {}} />);
    expect(screen.getByText("About 720p, 320 MB")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(enqueueJob).toHaveBeenCalled());
    const [spec, requiredBytes] = vi.mocked(enqueueJob).mock.calls[0]!;
    expect(spec).toMatchObject({
      format:
        "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/best[height<=720]/best",
      extraArgs: ["--merge-output-format", "mp4", "--recode-video", "mp4"],
      outputDir: "/tmp/downloads",
    });
    expect(requiredBytes).toBeNull();
  });

  it("keeps the exact format table one click away", () => {
    render(<ProbeView probe={probe} onClear={() => {}} />);
    expect(
      screen.queryByRole("radiogroup", { name: "Download format" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Choose an exact format…" }),
    );
    expect(
      screen.getByRole("radiogroup", { name: "Download format" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to quality" }));
    expect(
      screen.getByRole("combobox", { name: "Quality for this video" }),
    ).toBeTruthy();
  });
});
