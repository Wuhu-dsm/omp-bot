import type { Socket } from "node:net";

export const maxFrame = 512 * 1024;

/** One bounded JSON object per line. Never re-scan bytes of a previous fragment. */
export function channel(socket: Socket, receive: (obj: unknown) => void, closed: () => void) {
  let chunks: Buffer[] = [];
  let size = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  socket.on("error", () => socket.destroy());
  socket.once("close", closed);
  socket.on("data", (chunk: Buffer) => {
    let off = 0;
    try {
      while (off < chunk.length && !socket.destroyed) {
        const lf = chunk.indexOf(10, off);
        const part = chunk.subarray(off, lf < 0 ? chunk.length : lf);
        size += part.length;
        if (size >= maxFrame || chunks.length > 2048) throw Error("large_frame");
        if (lf < 0) {
          chunks.push(part);
          return;
        }
        const bytes = chunks.length ? Buffer.concat([...chunks, part], size) : part;
        chunks = [];
        size = 0;
        off = lf + 1;
        receive(JSON.parse(decoder.decode(bytes)));
      }
    } catch {
      socket.destroy();
    }
  });
  return (value: unknown) => {
    if (socket.destroyed) return false;
    const line = JSON.stringify(value) + "\n";
    if (Buffer.byteLength(line) > maxFrame || socket.writableLength > 4 * maxFrame) {
      socket.destroy();
      return false;
    }
    try {
      socket.write(line);
      return true;
    } catch {
      socket.destroy();
      return false;
    }
  };
}
