import { StringDecoder } from "string_decoder";

// Longer lines are cut to this length. yt-dlp writes short lines, so only a
// runaway process gets here, and it must not grow memory without bound.
export const MAX_LINE_LENGTH = 64 * 1024;

export interface LineReader {
  push(chunk: Buffer): void;
  flush(): void;
}

export function createLineReader(handle: (line: string) => void): LineReader {
  const decoder = new StringDecoder("utf8");
  let buffered = "";
  return {
    // Only the new text is searched, so a long line arriving in many
    // chunks costs time in proportion to its length.
    push(chunk) {
      const text = decoder.write(chunk);
      let start = 0;
      for (
        let end = text.indexOf("\n");
        end >= 0;
        end = text.indexOf("\n", start)
      ) {
        handle(capped(buffered + text.slice(start, end)));
        buffered = "";
        start = end + 1;
      }
      if (buffered.length < MAX_LINE_LENGTH)
        buffered = capped(buffered + text.slice(start));
    },
    flush() {
      buffered += decoder.end();
      if (!buffered) return;
      const remainder = capped(buffered);
      buffered = "";
      handle(remainder);
    },
  };
}

function capped(line: string): string {
  return line.length > MAX_LINE_LENGTH ? line.slice(0, MAX_LINE_LENGTH) : line;
}
