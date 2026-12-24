import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { postgresStore } from "../../../lib/db/src/store";
import { createApp } from "./app";
import { compatibleClassifier } from "./routes/assistant";
const env = process.env;
for (const name of [
  "CLERK_SECRET_KEY",
  "CLERK_PUBLISHABLE_KEY",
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
const app = createApp(postgresStore(drizzle(pool)), origin.origin, classify);
const server = app.listen(
  Number(env.PORT || 3000),
  env.HOST || "127.0.0.1",
  () => console.log("Finance Copilot server ready."),
);
process.on("SIGTERM", () => server.close(() => pool.end()));
