import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { fixture } from "../artifacts/mockup-sandbox/fixture";
const api = fixture(),
  root = new URL("./client/", import.meta.url);
const mime: Record<string, string> = {
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
};
const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  );
  if (req.url?.startsWith("/api/finance/")) {
    req.url = req.url.slice(12);
    return api(req, res);
  }
  const path = (req.url ?? "/").split("?")[0];
  const name = /^\/(assets|banks|photos)\/[A-Za-z0-9._-]+$/.test(path)
    ? path.slice(1)
    : "index.html";
  try {
    const asset = new URL(name, root);
    const accept = req.headers["accept-encoding"] || "";
    const br = accept
      .split(",")
      .map((x) => x.trim())
      .find((x) => /^br(;|$)/i.test(x));
    const compressed =
      br && !/;\s*q=0(?:\.0+)?(?:;|$)/i.test(br) && /\.(js|css|svg)$/.test(name)
        ? await readFile(new URL(name + ".br", root)).catch(() => null)
        : null;
    const data = compressed ?? (await readFile(asset));
    res.setHeader("Vary", "Accept-Encoding");
    if (compressed) res.setHeader("Content-Encoding", "br");
    res.setHeader(
      "Content-Type",
      mime[extname(name)] || "application/octet-stream",
    );
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
server.on("error", (err) => {
  console.error("Could not start the demo.", err.message);
  process.exitCode = 1;
});
server.listen(
  Number(process.env.DEMO_PORT ?? 4173),
  process.env.DEMO_DOCKER === "true" ? "0.0.0.0" : "127.0.0.1",
  () => {
    const addr = server.address();
    if (addr && typeof addr !== "string")
      console.log(
        "Finance Copilot • Open http://127.0.0.1:" +
          addr.port +
          "/app\nFictional data only. Stop with Ctrl+C. Demo data clears on restart.",
      );
  },
);
