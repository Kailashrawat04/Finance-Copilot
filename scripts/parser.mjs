// Internal service. Never persist a file or pass user paths to a shell.
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { spawn } from "node:child_process";
const token = process.env.PARSER_TOKEN;
if (!token || token.length < 24) throw Error("Set a strong service token.");
function scan(bytes) {
  return new Promise((resolve, reject) => {
    const s = createConnection({
      host: process.env.CLAMD_HOST || "scanner",
      port: Number(process.env.CLAMD_PORT || 3310),
    });
    let reply = "";
    const timer = setTimeout(() => s.destroy(new Error("timeout")), 5500);
    s.on("close", () => clearTimeout(timer)).on("error", reject);
    s.on("connect", () => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(bytes.length);
      s.write(
        Buffer.concat([
          Buffer.from("zINSTREAM\0"),
          len,
          bytes,
          Buffer.alloc(4),
        ]),
      );
    });
    s.on("data", (chunk) => {
      reply += chunk;
      if (reply.length > 512) s.destroy(new Error("invalid reply"));
      if (reply.includes("\0")) s.end();
    });
    s.on("end", () => {
      if (!reply.includes("\0")) reject(Error());
      else resolve(reply.trim() === "stream: OK\0");
    });
  });
}
function convert(bin, args, bytes) {
  return new Promise((resolve, reject) => {
    const p = spawn(
      "prlimit",
      ["--as=268435456", "--cpu=3", "--", bin, ...args],
      {
        timeout: 3500,
        killSignal: "SIGKILL",
        env: { PATH: "/usr/bin:/bin", LANG: "C" },
      },
    );
    let text = "";
    p.stdout.on("data", (buf) => {
      text += buf;
      if (text.length > 65536) p.kill("SIGKILL");
    });
    p.stderr.resume();
    p.stdin.on("error", () => {});
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(text) : reject(Error())));
    p.stdin.end(bytes);
  });
}
let busy = 0;
createServer(async (req, res) => {
  const end = (code, msg = "") => {
    res.writeHead(code, { "Cache-Control": "no-store" });
    res.end(msg);
  };
  if (req.method !== "POST" || req.headers.authorization !== "Bearer " + token)
    return end(403);
  if (!["/inspect/csv", "/inspect/pdf"].includes(req.url)) return end(404);
  if (busy >= 2) return end(503);
  busy++;
  try {
    let n = 0;
    const parts = [];
    for await (const chunk of req) {
      n += chunk.length;
      if (n > 262144) return end(422);
      parts.push(chunk);
    }
    const b = Buffer.concat(parts),
      pdf = req.url.endsWith("pdf");
    if (
      !n ||
      pdf !== b.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
      (!pdf && (b.includes(0) || n > 65536))
    )
      return end(422);
    if (!(await scan(b))) return end(422);
    try {
      if (pdf) {
        const info = await convert("pdfinfo", ["-"], b);
        if (
          !/^Pages:\s+[1-5]\s*$/m.test(info) ||
          !/^Encrypted:\s+no/m.test(info)
        )
          return end(422);
        return end(
          200,
          (
            await convert("pdftotext", ["-layout", "-nopgbrk", "-", "-"], b)
          ).replace(/\f/g, "\n"),
        );
      }
      return end(200, new TextDecoder("utf-8", { fatal: true }).decode(b));
    } catch {
      return end(422);
    }
  } catch {
    end(503);
  } finally {
    busy--;
  }
}).listen(
  Number(process.env.PARSER_PORT || 8090),
  process.env.PARSER_HOST || "127.0.0.1",
);
