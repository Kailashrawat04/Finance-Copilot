import { Queue, QueueEvents, Worker } from "bullmq";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { encryption, connection } from "./shared";
import { Breaker } from "./operations";
import { inspect } from "./routes/imports";
import { fail, Problem } from "./routes/ledger";
import type { Row } from "../../../lib/finance/src/books";
const queueName = "statement-inspection-v1";
function background(url: string) {
  const db = new Redis(url, {
    maxRetriesPerRequest: null,
    connectTimeout: 3000,
  });
  db.on("error", () => {});
  return db;
}
export function queueClient(url: string, secret: string) {
  const codec = encryption(secret),
    redis = connection(url),
    listener = background(url);
  const q = new Queue(queueName, { connection: redis });
  const events = new QueueEvents(queueName, { connection: listener });
  const breaker = new Breaker();
  events.on("error", () => {});
  q.on("error", () => {});
  return {
    ready: async () => {
      await Promise.all([q.waitUntilReady(), events.waitUntilReady()]);
    },
    async submit(input: unknown): Promise<Row[]> {
      const id = randomUUID(),
        key = "fc:upload:" + id;
      try {
        const result = await breaker.call(async () => {
          await redis.set(key, codec.seal(key, input), "EX", 20);
          const job = await q.add(
            "inspect",
            { id },
            {
              jobId: id,
              removeOnComplete: true,
              removeOnFail: true,
              attempts: 1,
            },
          );
          const status = await job.waitUntilFinished(events, 15500);
          if (status !== "ready") throw Error("Inspection unavailable");
          const out = await redis.getdel(key + ":result");
          if (!out) throw Error("Inspection expired");
          return codec.open(key + ":result", out);
        });
        if (result.refused)
          return fail(
            422,
            "Invalid statement or rejected file. Check the layout.",
          );
        return result.rows;
      } catch (e) {
        if (e instanceof Problem) throw e;
        return fail(503, "Statement inspection unavailable. No rows posted.");
      } finally {
        void redis.del(key, key + ":result").catch(() => {});
      }
    },
    async close() {
      await Promise.all([q.close(), events.close()]);
      redis.disconnect();
      listener.disconnect();
    },
  };
}
export function inspectionWorker(url: string, secret: string) {
  const codec = encryption(secret),
    redis = background(url),
    breaker = new Breaker();
  const worker = new Worker(
    queueName,
    async (job) => {
      if (job.data.id !== job.id || job.name !== "inspect")
        throw Error("Unknown job");
      const key = "fc:upload:" + job.id;
      const raw = await redis.getdel(key);
      if (!raw) return "expired";
      const result = await breaker.call(async () => {
        try {
          return { rows: await inspect(codec.open(key, raw)) };
        } catch (e) {
          if (e instanceof Problem && e.status < 500) return { refused: true };
          throw Error("Scanner unavailable");
        }
      });
      await redis.set(
        key + ":result",
        codec.seal(key + ":result", result),
        "EX",
        20,
      );
      return "ready";
    },
    { connection: redis, concurrency: 2 },
  );
  worker.on("error", () => {});
  return {
    worker,
    async close() {
      await worker.close();
      redis.disconnect();
    },
  };
}
