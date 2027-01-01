import { createConnection } from "node:net";
import { createReadStream } from "node:fs";
import { once } from "node:events";
import { config } from "./config.ts";
import { ApiError } from "./http.ts";

export const failures = new Map<string, number>();
export const signal = (name: string) => failures.set(name, Date.now());

async function command(input?: Buffer | string) {
  const socket = createConnection({ host: config.CLAMD_HOST, port: config.CLAMD_PORT });
  const timer = setTimeout(() => socket.destroy(Error("Scanner timeout")), input ? 180000 : 3500);
  const send = (data: Buffer | string) =>
    new Promise<void>((ok, fail) => socket.write(data, (err) => (err ? fail(err) : ok())));
  try {
    await once(socket, "connect");
    const reply = new Promise<string>((ok, fail) => {
      let text = "";
      socket.on("error", fail);
      socket.once("close", () => fail(Error("Scanner closed the connection")));
      socket.on("data", (chunk) => {
        text += chunk.toString("utf8");
        if (text.length > 4096) fail(Error("Invalid scanner reply"));
        if (text.includes("\0")) ok(text.split("\0")[0] ?? "");
      });
    });
    // The daemon may reject a stream while the client still has data to send.
    void reply.catch(() => {});
    if (!input) await send("zPING\0");
    else {
      await send("zINSTREAM\0");
      const source =
        typeof input === "string" ? createReadStream(input, { highWaterMark: 256 * 1024 }) : [input];
      for await (const chunk of source) {
        const frame = Buffer.alloc(4);
        frame.writeUInt32BE(chunk.length);
        await send(frame);
        await send(chunk);
      }
      await send(Buffer.alloc(4));
    }
    return await reply;
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}
export async function scannerHealth() {
  if (!config.CLAMD_HOST) return null;
  try {
    return (await command()) === "PONG";
  } catch {
    return false;
  }
}
export async function scan(input: Buffer | string) {
  if (!config.CLAMD_HOST) return;
  const response = await command(input).catch(() => "");
  if (response === "stream: OK") return;
  if (response.endsWith(" FOUND"))
    throw new ApiError(415, "File rejected by security screening. Choose a different file.");
  signal("scanner");
  throw new ApiError(503, "File screening is unavailable. Nothing was published. Try again later.");
}
