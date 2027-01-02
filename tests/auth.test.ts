import { test } from "node:test";
import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { createApp } from "../artifacts/api-server/src/app";
test("Express denies a request without a Clerk session before any ledger read", async () => {
  process.env.CLERK_TELEMETRY_DISABLED = "1";
  process.env.CLERK_PUBLISHABLE_KEY =
    "pk_test_" + Buffer.from("example.clerk.accounts.dev$").toString("base64");
  process.env.CLERK_SECRET_KEY = "sk_test_" + "x".repeat(30);
  let reads = 0;
  const app = createApp(
    {
      async run() {
        reads++;
        throw Error("unauthorized read");
      },
    },
    "http://localhost:3000",
  );
  const req = new IncomingMessage(new Socket());
  Object.defineProperty(req.socket, "remoteAddress", { value: "127.0.0.1" });
  req.url = "/api/finance/dashboard";
  req.method = "GET";
  req.headers = { host: "localhost:3000", accept: "application/json" };
  const res = new ServerResponse(req);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("No response")), 3500);
    res.end = (() => {
      clearTimeout(timer);
      resolve();
      return res;
    }) as typeof res.end;
    app(req, res);
  });
  assert.equal(res.statusCode, 401);
  assert.equal(reads, 0);
  assert.match(String(res.getHeader("Cache-Control")), /no-store/);
  assert.match(
    String(res.getHeader("Content-Security-Policy")),
    /object-src 'none'/,
  );
});
