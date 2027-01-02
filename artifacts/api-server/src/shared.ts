import { Redis } from "ioredis";
import {
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import { Breaker, cacheMetric } from "./operations";
import { fail } from "./routes/ledger";
import type { RequestHandler } from "express";
import { ipKeyGenerator } from "express-rate-limit";
export function encryption(secret: string) {
  if (!/^[0-9a-f]{64}$/i.test(secret))
    throw Error("A random 32-byte hex DATA_KEY is required.");
  const key = Buffer.from(secret, "hex");
  return {
    seal(context: string, value: unknown) {
      const iv = randomBytes(12),
        cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(context));
      return Buffer.concat([
        iv,
        cipher.update(JSON.stringify(value)),
        cipher.final(),
        cipher.getAuthTag(),
      ]).toString("base64");
    },
    open(context: string, raw: string) {
      const bytes = Buffer.from(raw, "base64"),
        dec = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      dec.setAAD(Buffer.from(context));
      dec.setAuthTag(bytes.subarray(-16));
      return JSON.parse(
        Buffer.concat([
          dec.update(bytes.subarray(12, -16)),
          dec.final(),
        ]).toString("utf8"),
      );
    },
  };
}
const digest = (input: string) =>
  createHash("sha256").update(input).digest("hex");
export function connection(url: string) {
  const db = new Redis(url, {
    enableOfflineQueue: false,
    commandTimeout: 900,
    maxRetriesPerRequest: 1,
    connectTimeout: 1600,
    retryStrategy: (n) => Math.min(n * 300, 5000),
  });
  db.on("error", () => {});
  return db;
}
export function shared(
  redis: Redis,
  secret: string,
  revision: (owner: string) => Promise<number>,
) {
  const codec = encryption(secret),
    breaker = new Breaker(3, 5000);
  const gate =
    (type: "ip" | "write" | "login", limit: number): RequestHandler =>
    async (req, res, next) => {
      const identity =
        type === "write"
          ? res.locals.owner
          : ipKeyGenerator(req.ip || req.socket.remoteAddress || "127.0.0.1");
      const key = "fc:limit:" + type + ":" + digest(identity);
      let count;
      try {
        count = await redis.eval(
          "local v=redis.call('INCR',KEYS[1]); if v==1 then redis.call('EXPIRE',KEYS[1],60) end; return v",
          1,
          key,
        );
      } catch {
        if (type === "ip") {
          next();
          return;
        }
        return fail(
          503,
          "Shared request limits unavailable. Retry in a moment.",
        );
      }
      if (Number(count) > limit) {
        res
          .set("Retry-After", "60")
          .status(429)
          .json({ message: "Too many requests. Retry in a minute." });
        return;
      }
      next();
    };
  return {
    gate,
    async cached(owner: string, url: string, load: () => Promise<unknown>) {
      if (
        !/^\/(overview|dashboard|accounts|history)(\?|$)/.test(url) ||
        url.length > 1200
      )
        return load();
      const rev = await revision(owner);
      const key = "fc:read:v21:" + digest(JSON.stringify([owner, rev, url]));
      try {
        const raw = await breaker.call(() => redis.get(key));
        if (raw) {
          const data = codec.open(key, raw);
          cacheMetric.inc({ outcome: "hit" });
          return data;
        }
      } catch {
        cacheMetric.inc({ outcome: "bypass" });
        return load();
      }
      cacheMetric.inc({ outcome: "miss" });
      const result = await load();
      if (JSON.stringify(result).length <= 192000) {
        try {
          await breaker.call(() =>
            redis.set(key, codec.seal(key, result), "EX", 30),
          );
        } catch {
          cacheMetric.inc({ outcome: "store_failure" });
        }
      }
      return result;
    },
  };
}
