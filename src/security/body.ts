// Bound network body reading by bytes and total elapsed time. A stalled stream
// cannot hold a handler indefinitely; cancellation itself must not hold it open.
export async function readJson(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  timeoutMs = 10000,
): Promise<unknown> {
  if (!body) throw Error("Missing body");
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let data = "";
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Error("Body read timeout")), timeoutMs);
  });
  const deadline = performance.now() + timeoutMs;
  async function consume() {
    for (;;) {
      const { done, value } = await reader.read();
      // Already queued chunks can otherwise starve the timer.
      if (performance.now() >= deadline) throw Error("Body read timeout");
      if (done) return JSON.parse(data + decoder.decode());
      limit -= value.length;
      if (limit < 0) throw Error("Body too large");
      data += decoder.decode(value, { stream: true });
    }
  }
  try {
    // One race per body avoids retaining a promise handler for every chunk.
    return await Promise.race([consume(), timeout]);
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}
