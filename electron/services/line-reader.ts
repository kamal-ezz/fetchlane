import { StringDecoder } from "string_decoder";

export interface LineReader {
  push(chunk: Buffer): void;
  flush(): void;
}

export function createLineReader(handle: (line: string) => void): LineReader {
  const decoder = new StringDecoder("utf8");
  let buffered = "";
  return {
    push(chunk) {
      buffered += decoder.write(chunk);
      const lines = buffered.split("\n");
      buffered = lines.pop()!;
      for (const line of lines) handle(line);
    },
    flush() {
      buffered += decoder.end();
      if (!buffered) return;
      const remainder = buffered;
      buffered = "";
      handle(remainder);
    },
  };
}
