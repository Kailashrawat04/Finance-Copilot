// One-shot administrator task for an isolated Compose database.
import pg from "pg";
const { DATABASE_URL, API_DB_PASSWORD, WORKER_DB_PASSWORD } = process.env;
if (
  !DATABASE_URL ||
  ![API_DB_PASSWORD, WORKER_DB_PASSWORD].every((s) =>
    /^[a-f0-9]{48,128}$/.test(s || ""),
  )
)
  throw Error("Set separate hex service passwords.");
const backupPassword = process.env.BACKUP_DB_PASSWORD;
if (backupPassword && !/^[a-f0-9]{48,128}$/.test(backupPassword))
  throw Error("Set a random backup service password.");
const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
try {
  await db.query("BEGIN");
  for (const [role, pass] of [
    ["ledger_api", API_DB_PASSWORD],
    ["ledger_worker", WORKER_DB_PASSWORD],
    ...(backupPassword ? [["ledger_backup", backupPassword]] : []),
  ]) {
    const prior = await db.query("SELECT 1 FROM pg_roles WHERE rolname=$1", [
      role,
    ]);
    if (!prior.rowCount) await db.query("CREATE ROLE " + role + " LOGIN");
    await db.query(
      "ALTER ROLE " + role + " PASSWORD " + pg.escapeLiteral(pass),
    );
  }
  if (backupPassword)
    await db.query(
      `GRANT USAGE ON SCHEMA public,drizzle TO ledger_backup; GRANT SELECT ON ALL TABLES IN SCHEMA public,drizzle TO ledger_backup; GRANT SELECT ON ALL SEQUENCES IN SCHEMA public,drizzle TO ledger_backup;`,
    );
  await db.query(`
 REVOKE CREATE ON SCHEMA public FROM PUBLIC;
 GRANT USAGE ON SCHEMA public TO ledger_api,ledger_worker;
 GRANT SELECT,INSERT,UPDATE ON finance_workspaces,finance_transactions,finance_settings,finance_budgets TO ledger_api;
 GRANT SELECT,INSERT,UPDATE,DELETE ON finance_accounts TO ledger_api;
 GRANT SELECT,INSERT ON finance_journals,finance_receipts TO ledger_api;
 GRANT INSERT ON finance_outbox TO ledger_api;
 GRANT SELECT ON finance_notifications TO ledger_api;
 GRANT SELECT ON finance_logins TO ledger_api;
 GRANT SELECT,INSERT,DELETE ON finance_sessions TO ledger_api;
 GRANT SELECT,UPDATE(delivered_at) ON finance_outbox TO ledger_worker;
 GRANT INSERT,SELECT ON finance_notifications TO ledger_worker;
 COMMIT;`);
} finally {
  await db.end();
}
