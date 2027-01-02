import { empty } from "../../lib/finance/src/common";
import type { Books } from "../../lib/finance/src/books";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  dispatch,
  errorResponse,
  fail,
  type Store,
} from "../api-server/src/routes/finance";
export function fixture() {
  const ledgers = new Map<string, Books>();
  const store: Store = {
    fixture: true,
    async run(owner, write, fn) {
      const d: Books = structuredClone(
        ledgers.get(owner) ?? { ...empty(), receipts: {} },
      );
      const result = fn(d);
      if (write) {
        d.revision++;
        ledgers.set(owner, d);
      }
      return result;
    },
  };
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    try {
      const host = req.headers.host ?? "";
      if (
        !/^(localhost|127\.0\.0\.1):[0-9]+$/.test(host) ||
        req.headers["sec-fetch-site"] === "cross-site" ||
        (req.method !== "GET" && req.headers.origin !== "http://" + host)
      )
        fail(403, "Open the demo on this computer.");
      const name = req.headers["x-demo-profile"] === "B" ? "B" : "A";
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 355000) fail(413, "Request too large.");
      }
      let body;
      try {
        if (raw) body = JSON.parse(raw);
      } catch {
        fail(400, "Invalid JSON.");
      }
      if (req.method === "POST" && req.url === "/demo/reset") {
        ledgers.delete(name);
        res.end('{"ok":true}');
        return;
      }
      const result = await dispatch(
        store,
        name,
        req.method!,
        req.url!,
        body,
        undefined,
        req.headers["idempotency-key"] as string | undefined,
      );
      if (req.method === "POST" && req.url === "/imports") res.statusCode = 202;
      res.end(JSON.stringify(result));
    } catch (e) {
      const p = errorResponse(e);
      res.statusCode = p.status;
      res.end(JSON.stringify({ message: p.message }));
    }
  };
}
