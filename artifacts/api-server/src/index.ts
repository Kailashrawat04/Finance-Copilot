import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { postgresStore } from "../../../lib/db/src/store";
import { createApp } from "./app";
import { compatibleClassifier } from "./routes/assistant";
import { sessions } from "./auth";
import { shared, connection } from "./shared";
import { queueClient } from "./inspection-queue";
import { bootTelemetry, Breaker } from "./operations";
const telemetry = bootTelemetry();
const env = process.env,
  local = env.AUTH_MODE === "local";
if (env.REDIS_URL && (!env.CURSOR_SECRET || !env.DATA_KEY))
  throw Error("Shared replicas require DATA_KEY and CURSOR_SECRET");
for (const name of [
  ...(local ? [] : ["CLERK_SECRET_KEY", "CLERK_PUBLISHABLE_KEY"]),
  "DATABASE_URL",
  "APP_ORIGIN",
])
  if (!env[name]) throw Error(name + " is required.");
const origin = new URL(env.APP_ORIGIN!);
if (
  origin.origin !== env.APP_ORIGIN ||
  (!["localhost", "127.0.0.1"].includes(origin.hostname) &&
    origin.protocol !== "https:")
)
  throw Error("Set APP_ORIGIN to your exact HTTPS origin.");
const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  statement_timeout: 12000,
  idle_in_transaction_session_timeout: 20000,
  connectionTimeoutMillis: 5000,
});
pool.on("error", () => console.error("Database connection error."));
const classify =
  env.ENABLE_AI_CLASSIFIER === "true" &&
  env.OPENAI_API_KEY &&
  env.OPENAI_CHAT_URL &&
  env.OPENAI_MODEL
    ? compatibleClassifier(
        env.OPENAI_CHAT_URL,
        env.OPENAI_API_KEY,
        env.OPENAI_MODEL,
      )
    : undefined;
const redis = env.REDIS_URL ? connection(env.REDIS_URL) : undefined;
const inspection = env.REDIS_URL
  ? queueClient(env.REDIS_URL, env.DATA_KEY!)
  : undefined;
const store = postgresStore(drizzle(pool));
store.inspectFile = inspection?.submit;
const circuit = new Breaker();
const app = createApp(
  store,
  origin.origin,
  classify ? (q) => circuit.call(() => classify(q)) : undefined,
  {
    sessions: local ? sessions(pool) : undefined,
    behindProxy: env.BEHIND_PROXY === "true",
    metricsToken: env.METRICS_TOKEN,
    distributed: redis
      ? shared(
          redis,
          env.DATA_KEY!,
          async (owner) =>
            (
              await pool.query(
                "SELECT revision FROM finance_workspaces WHERE owner=$1",
                [owner],
              )
            ).rows[0]?.revision ?? 0,
        )
      : undefined,
    ready: async () => {
      await pool.query("SELECT 1 FROM finance_journals LIMIT 1");
    },
    events: async (owner: string) =>
      (
        await pool.query(
          "SELECT id,revision,created_at FROM finance_notifications WHERE owner=$1 ORDER BY revision DESC LIMIT 20",
          [owner],
        )
      ).rows,
  },
);
const server = app.listen(
  Number(env.PORT || 3000),
  env.HOST || "127.0.0.1",
  () => console.log("Finance Copilot server ready."),
);
server.requestTimeout = 25000;
server.headersTimeout = 10000;
server.keepAliveTimeout = 5000;
process.once("SIGTERM", () =>
  server.close(async () => {
    redis?.disconnect();
    await Promise.allSettled([
      pool.end(),
      telemetry.shutdown(),
      inspection?.close(),
    ]);
  }),
);
