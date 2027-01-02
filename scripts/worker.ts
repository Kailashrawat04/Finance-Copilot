import { inspectionWorker } from "../artifacts/api-server/src/inspection-queue";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import pg from "pg";
import { deliver } from "../lib/db/src/events";
const { WORKER_DATABASE_URL, REDIS_URL } = process.env;
if (!WORKER_DATABASE_URL || !REDIS_URL)
  throw Error("Set WORKER_DATABASE_URL and REDIS_URL");
const inspection = process.env.DATA_KEY
  ? inspectionWorker(REDIS_URL, process.env.DATA_KEY)
  : undefined;
const pool = new pg.Pool({
  connectionString: WORKER_DATABASE_URL,
  max: 3,
  connectionTimeoutMillis: 3500,
  statement_timeout: 5000,
});
const quiet = () =>
  console.error(JSON.stringify({ event: "relay.dependency_unavailable" }));
const redis = new Redis(REDIS_URL, {
  maxRetriesPerRequest: null,
  connectTimeout: 4000,
});
const queue = new Queue("ledger-revisions", { connection: redis });
const worker = new Worker(
  "ledger-revisions",
  async (job) => {
    if (job.name !== "workspace.changed.v1" || job.data.id !== job.id)
      throw Error("Unexpected event");
    await deliver(pool, job.data.id);
  },
  { connection: redis, concurrency: 2 },
);
pool.on("error", quiet);
redis.on("error", quiet);
worker.on("error", quiet);
queue.on("error", quiet);
let stopping = false;
async function relay() {
  try {
    if (redis.status === "ready") {
      const { rows } = await pool.query(
        "SELECT id FROM finance_outbox WHERE delivered_at IS NULL ORDER BY created_at LIMIT 50",
      );
      for (const { id } of rows) {
        if (stopping) break;
        await queue.add(
          "workspace.changed.v1",
          { id },
          {
            jobId: id,
            attempts: 4,
            backoff: { type: "exponential", delay: 1500 },
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
      }
    }
  } catch {
    quiet();
  }
  if (!stopping) setTimeout(relay, 2000);
}
void relay();
process.once("SIGTERM", async () => {
  stopping = true;
  await inspection?.close();
  await worker.close();
  await queue.close();
  redis.disconnect();
  await pool.end();
});
