import { until } from "./fixture.ts";
import type { openTUI } from "./tui.ts";
type PTY = Awaited<ReturnType<typeof openTUI>>;

// Feed a real OSC 5522 paste event. An image-only HTML clip has no local source
// path. The OMP UI decodes the clipboard and assigns per-submission references.
// Keep the terminal handshake separate from SDK and desktop request rendering.
export async function pasteImage(tty: PTY, png: Buffer) {
  const osc = "\x1b]5522;type=read:", end = "\x07";
  const htmlType = Buffer.from("text/html").toString("base64");
  const mime = ":mime=" + htmlType;
  const atom = { type: "image", n: 1, dims: { w: png.readUInt32BE(16), h: png.readUInt32BE(20) } };
  const html = '<div style="white-space: pre-wrap"><img src="data:image/png;base64,' + png.toString("base64")
    + '" data-omp-atom="' + JSON.stringify(atom).replaceAll('"', "&quot;") + '" alt=""> </div>';
  const offer = (status: string) => osc + "status=" + status + end;
  const part = (data: string) => offer("DATA" + mime + ";" + data);
  tty.clear();
  tty.write(offer("OK") + part("") + offer("DONE"));
  await until(() => tty.hasOsc(osc + mime.slice(1) + end), 5000, "TUI requested clipboard HTML");
  const bytes = Buffer.from(html);
  tty.write(offer("OK"));
  for (let at = 0; at < bytes.length; at += 1024)
    tty.write(part(bytes.subarray(at, at + 1024).toString("base64")));
  tty.write(offer("DONE"));
}
