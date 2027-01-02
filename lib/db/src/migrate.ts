import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
if (!process.env.DATABASE_URL) throw Error("DATABASE_URL required.");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  await migrate(drizzle(pool), { migrationsFolder: "lib/db/migrations" });
} finally {
  await pool.end();
}
