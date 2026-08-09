export interface HlsDownloadCheckpoint {
  jobId: string;
  sourceUrl: string;
  mediaUrl: string;
  outputPath: string;
  workDir: string;
  fingerprint: string;
  completed: string[];
  phase: "downloading" | "assembled" | "remuxed";
}

export interface HlsDownloadProgress {
  downloadedBytes: number;
  totalBytes: null;
  speedBps: number | null;
  etaSeconds: number | null;
  percent: number;
  stage?: "processing" | null;
}

export interface HlsRequestSession {
  userAgent: string;
  fetch(url: string, init: RequestInit): Promise<Response>;
}
