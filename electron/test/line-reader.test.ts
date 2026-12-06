import { describe, expect, it } from "vitest";
import { createLineReader, MAX_LINE_LENGTH } from "../services/line-reader";

function collect(chunks: Buffer[]): string[] {
  const lines: string[] = [];
  const reader = createLineReader((line) => lines.push(line));
  for (const chunk of chunks) reader.push(chunk);
  reader.flush();
  return lines;
}

describe("createLineReader", () => {
  it("cuts a runaway line instead of buffering all of it", () => {
    const chunk = Buffer.from("x".repeat(16 * 1024));
    const chunks = Array.from({ length: 2_000 }, () => chunk);
    const started = performance.now();
    const lines = collect([...chunks, Buffer.from("\nnext\n")]);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(lines.map((line) => line.length)).toEqual([MAX_LINE_LENGTH, 4]);
  });

  it("splits lines across chunk boundaries", () => {
    expect(
      collect([Buffer.from("first\nsec"), Buffer.from("ond\nthird")]),
    ).toEqual(["first", "second", "third"]);
  });

  it("keeps multi-byte characters intact when split across chunks", () => {
    const encoded = Buffer.from("Café 日本語\n", "utf8");
    const chunks = [
      encoded.subarray(0, 4),
      encoded.subarray(4, 9),
      encoded.subarray(9),
    ];

    expect(collect(chunks)).toEqual(["Café 日本語"]);
  });

  it("emits a trailing line without a newline only on flush", () => {
    const lines: string[] = [];
    const reader = createLineReader((line) => lines.push(line));

    reader.push(Buffer.from("no newline yet"));
    expect(lines).toEqual([]);

    reader.flush();
    expect(lines).toEqual(["no newline yet"]);
  });

  it("does not emit anything when the stream ends cleanly", () => {
    expect(collect([Buffer.from("done\n")])).toEqual(["done"]);
  });
});
