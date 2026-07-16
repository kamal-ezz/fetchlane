export interface ParsedBatchUrl {
  value: string;
  key: string;
  summary: string;
}

export interface BatchUrlAnalysis {
  valid: ParsedBatchUrl[];
  duplicateCount: number;
  invalidCount: number;
}

export function analyzeBatchUrls(input: string): BatchUrlAnalysis {
  const seen = new Set<string>();
  const valid: ParsedBatchUrl[] = [];
  let duplicateCount = 0;
  let invalidCount = 0;

  for (const line of input.split(/\r?\n/)) {
    const value = line.trim();
    if (!value) continue;

    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      invalidCount += 1;
      continue;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      invalidCount += 1;
      continue;
    }

    const key = parsed.href;
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }

    seen.add(key);
    valid.push({
      value,
      key,
      summary: `${parsed.hostname}${parsed.pathname !== "/" ? parsed.pathname : ""}`,
    });
  }

  return { valid, duplicateCount, invalidCount };
}
