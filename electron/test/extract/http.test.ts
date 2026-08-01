import { describe, expect, it } from "vitest";
import { readBodyCapped } from "../../extract/http";

function responseFromChunks(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream);
}

describe("readBodyCapped", () => {
  it("reads a small body fully", async () => {
    await expect(
      readBodyCapped(responseFromChunks(["hello ", "world"])),
    ).resolves.toBe("hello world");
  });

  it("truncates past the byte cap instead of buffering everything", async () => {
    const response = responseFromChunks(["aaaa", "bbbb", "cccc"]);
    await expect(readBodyCapped(response, 6)).resolves.toBe("aaaabb");
  });

  it("truncates mid-chunk exactly at the cap", async () => {
    const response = responseFromChunks(["abcdefgh"]);
    await expect(readBodyCapped(response, 3)).resolves.toBe("abc");
  });

  it("handles empty bodies", async () => {
    await expect(readBodyCapped(new Response(null))).resolves.toBe("");
  });
});
