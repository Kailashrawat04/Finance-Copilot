import { defineConfig } from "drizzle-kit";
export default defineConfig({
  dialect: "postgresql",
  schema: "./lib/db/src/schema/finance.ts",
  out: "./lib/db/migrations",
});
