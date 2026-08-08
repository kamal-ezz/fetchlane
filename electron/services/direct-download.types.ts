export interface DirectDownloadPart {
  index: number;
  start: number;
  end: number;
  downloaded: number;
}

export interface DirectDownloadCheckpoint {
  jobId: string;
  url: string;
  tempPath: string;
  outputPath: string;
  etag: string | null;
  lastModified: string | null;
  totalBytes: number | null;
  parts: DirectDownloadPart[];
  phase: "downloading" | "published";
}

export interface DirectDownloadProgress {
  downloadedBytes: number;
  totalBytes: number | null;
  speedBps: number | null;
  etaSeconds: number | null;
  percent: number | null;
}
