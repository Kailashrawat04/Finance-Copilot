import { provision } from "../artifacts/api-server/src/auth";
import pg from "pg";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
const [name, owner] = process.argv.slice(2);
if (!name || !process.env.DATABASE_URL)
  throw Error("Supply a login name and an administrator DATABASE_URL.");
const output = new Writable({
  write(_chunk, _encoding, done) {
    done();
  },
});
const reader = createInterface({
  input: process.stdin,
  output,
  terminal: !!process.stdin.isTTY,
});
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  process.stdout.write("New password (12–256 characters, hidden) ");
  const pass = await reader.question("");
  process.stdout.write("\nRepeat password ");
  if (pass !== (await reader.question(""))) throw Error("Mismatch");
  await provision(pool, name, pass, owner);
  console.log(
    "\nCreated " + (owner ? "read-only viewer" : "owner") + " account.",
  );
} catch {
  console.error(
    "\nCould not create the account. Check unique username, matching passwords and administrator access.",
  );
  process.exitCode = 1;
} finally {
  reader.close();
  await pool.end();
}
