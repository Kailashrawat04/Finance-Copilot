import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import assert from "node:assert/strict";
import { deliver } from "../lib/db/src/events";
import { postgresStore } from "../lib/db/src/store";
import { dispatch } from "../artifacts/api-server/src/routes/finance";
import type { Dashboard } from "../lib/api-client-react/src/generated";
const { TEST_DATABASE_URL, API_DB_PASSWORD, WORKER_DB_PASSWORD } = process.env;
if (!TEST_DATABASE_URL || !API_DB_PASSWORD || !WORKER_DB_PASSWORD)
  throw Error("Supply a disposable database and both role passwords.");
function role(user: string, password: string) {
  const url = new URL(TEST_DATABASE_URL!);
  url.username = user;
  url.password = password;
  return new pg.Pool({ connectionString: url.href });
}
const worker = role("ledger_worker", WORKER_DB_PASSWORD),
  api = role("ledger_api", API_DB_PASSWORD);
try {
  const store = postgresStore(drizzle(api)),
    owner = crypto.randomUUID();
  for (const bankId of ["sbi", "hdfc"])
    await dispatch(
      store,
      owner,
      "POST",
      "/accounts",
      {
        bankId,
        type: "Savings",
        nickname: "Fixture",
        openingPaise: "20000",
        currency: "INR",
      },
      undefined,
      crypto.randomUUID(),
    );
  const { accounts } = (await dispatch(
    store,
    owner,
    "GET",
    "/dashboard",
  )) as Dashboard;
  await dispatch(store, owner, "POST", "/transactions", {
    id: crypto.randomUUID(),
    accountId: accounts[0].id,
    toAccountId: accounts[1].id,
    date: "2026-01-01",
    amountPaise: "50",
    category: "Transfer",
    description: "Transfer",
    status: "posted",
    kind: "transfer",
  });
  const { rows } = await worker.query(
    "SELECT id FROM finance_outbox WHERE owner=$1 ORDER BY revision",
    [owner],
  );
  assert.equal(rows.length, 3);
  const id = rows[2].id;
  const result = await Promise.all([deliver(worker, id), deliver(worker, id)]);
  assert.equal(result.filter(Boolean).length, 1);
  assert.equal(
    (
      await api.query("SELECT * FROM finance_notifications WHERE owner=$1", [
        owner,
      ])
    ).rows.length,
    1,
  );
  for (const sql of [
    "SELECT * FROM finance_accounts LIMIT 0",
    "UPDATE finance_transactions SET status='void' WHERE false",
    "DELETE FROM finance_journals WHERE false",
    "INSERT INTO finance_journals DEFAULT VALUES",
  ]) {
    await assert.rejects(worker.query(sql), { code: "42501" });
  }
  await assert.rejects(api.query("DELETE FROM finance_journals WHERE false"), {
    code: "42501",
  });
  console.log(
    "Separate database roles passed. Three committed operations produced three events. Two concurrent deliveries produced one notification. Five prohibited access checks passed.",
  );
} finally {
  await worker.end();
  await api.end();
}
