import { createServer, request } from "node:http";
import { lookup } from "node:dns/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

function strip(headers) {
  const copy = { ...headers };
  for (const key of [
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "forwarded",
    "x-forwarded-host",
    "x-forwarded-for",
    "x-forwarded-proto",
    "x-real-ip",
    ...(headers.connection || "")
      .toLowerCase()
      .split(",")
      .map((k) => k.trim()),
  ])
    delete copy[key];
  return copy;
}
export function gateway(discover) {
  let active = [],
    index = 0,
    refreshing = false;
  const refresh = async () => {
    if (refreshing) return;
    refreshing = true;
    try {
      const list = await discover();
      const ok = await Promise.all(
        list.map(async (url) => {
          try {
            const response = await fetch(url + "/health/ready", {
              signal: AbortSignal.timeout(1800),
              redirect: "error",
            });
            await response.arrayBuffer();
            return response.ok ? url : null;
          } catch {
            return null;
          }
        }),
      );
      active = ok.filter(Boolean);
    } catch {
      active = [];
    } finally {
      refreshing = false;
    }
  };
  const server = createServer((req, res) => {
    const fail = (code) => {
      if (!res.headersSent)
        res.writeHead(code, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
      res.end('{"message":"Service temporarily unavailable. Please retry."}');
    };
    if (!active.length) return fail(503);
    if (!req.url.startsWith("/") || req.url.startsWith("//")) return fail(400);
    const chosen = active[index++ % active.length];
    const headers = strip(req.headers);
    headers["x-forwarded-for"] = req.socket.remoteAddress;
    headers["x-forwarded-proto"] = "http";
    const upstream = request(
      chosen,
      { method: req.method, path: req.url, headers, timeout: 24000 },
      (response) => {
        res.writeHead(response.statusCode || 502, strip(response.headers));
        response.on("error", () => res.destroy());
        response.pipe(res);
      },
    );
    upstream.once("timeout", () => upstream.destroy());
    upstream.once("error", () => {
      active = active.filter((x) => x !== chosen);
      fail(502);
    });
    req.once("aborted", () => upstream.destroy());
    res.once("close", () => {
      if (!res.writableFinished) upstream.destroy();
    });
    req.pipe(upstream);
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 26000;
  return { server, refresh };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const { server, refresh } = gateway(async () =>
    (await lookup("api", { family: 4, all: true })).map(
      (r) => "http://" + r.address + ":3000",
    ),
  );
  await refresh();
  const timer = setInterval(refresh, 3000);
  server.listen(3000, "0.0.0.0");
  process.once("SIGTERM", () => {
    clearInterval(timer);
    server.close();
  });
}
