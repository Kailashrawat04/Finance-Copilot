import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
const file = ".env";
if (!existsSync(file)) throw Error("Copy .env.example to .env first.");
const env = readFileSync(file, "utf8");
for (const key of [
  "POSTGRES_PASSWORD",
  "API_DB_PASSWORD",
  "WORKER_DB_PASSWORD",
  "PARSER_TOKEN",
  "CURSOR_SECRET",
  "REDIS_PASSWORD",
  "BACKUP_KEY",
  "BACKUP_DB_PASSWORD",
  "DATA_KEY",
  "METRICS_TOKEN",
]) {
  if (!new RegExp("^" + key + "=", "m").test(env))
    appendFileSync(
      file,
      "\n" + key + "=" + randomBytes(32).toString("hex") + "\n",
      { mode: 0o600 },
    );
}
console.log("Added missing local service secrets. Keep .env private.");
