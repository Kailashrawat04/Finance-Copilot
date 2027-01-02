import { pageQuery } from "../lib/db/src/history";
import { parseFilters } from "../artifacts/api-server/src/routes/page";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { postgresStore } from "../lib/db/src/store";
import { dispatch } from "../artifacts/api-server/src/routes/finance";
import type { Page } from "../lib/finance/src/books";
import os from "node:os";
import pg from "pg";
import assert from "node:assert/strict";
if (!process.env.TEST_DATABASE_URL)
  throw Error("Set TEST_DATABASE_URL to a disposable PostgreSQL database.");
const pool = new pg.Pool({
  connectionString: process.env.TEST_DATABASE_URL,
  max: 1,
});
const db = drizzle(pool),
  store = postgresStore(db),
  owner = "history-" + crypto.randomUUID(),
  a = crypto.randomUUID();
try {
  await migrate(db, { migrationsFolder: "lib/db/migrations" });
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(
      "INSERT INTO finance_workspaces(owner,revision) VALUES ($1,1)",
      [owner],
    );
    await c.query(
      "INSERT INTO finance_accounts(owner,id,bank_id,nickname,account_type,currency,opening_paise,balance_paise,status,version,created_at,updated_at,archived) VALUES($1,$2,'sbi','Benchmark','Savings','INR',10000000,0,'manual',0,now(),now(),false)",
      [owner, a],
    );
    await c.query(
      "INSERT INTO finance_transactions(owner,id,account_id,kind,status,amount_paise,category,description,date,created_at,source) SELECT $1,gen_random_uuid(),$2,'expense','posted',100,'Food','Benchmark',DATE '2026-01-01'+ (i%28),timestamp '2026-02-01 00:00:00','manual' FROM generate_series(1,100000) i",
      [owner, a],
    );
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
  await pool.query("ANALYZE finance_transactions");
  const statement = pageQuery(
    db,
    owner,
    parseFilters(owner, "limit=100"),
  ).toSQL();
  const plan = (
    await pool.query(
      "EXPLAIN (ANALYZE,BUFFERS) " + statement.sql,
      statement.params,
    )
  ).rows.map((r) => r["QUERY PLAN"].replaceAll(owner, "sample"));
  const seen = new Set<string>(),
    times: number[] = [];
  let next = "",
    sum = 0n,
    prior = "",
    started = performance.now();
  do {
    const t = performance.now();
    const p = (await dispatch(
      store,
      owner,
      "GET",
      "/history?limit=100" + (next ? "&cursor=" + next : ""),
    )) as Page;
    times.push(performance.now() - t);
    assert.equal(p.items.length, 100);
    for (const row of p.items) {
      const k = row.date + row.createdAt + row.id;
      assert(!prior || prior > k);
      prior = k;
      assert(!seen.has(row.id));
      seen.add(row.id);
      sum += BigInt(row.amountPaise);
    }
    next = p.next ?? "";
  } while (next);
  const elapsed = performance.now() - started;
  assert.equal(seen.size, 100000);
  assert.equal(sum, 10000000n);
  assert.equal(
    String(sum),
    (
      await pool.query(
        "SELECT sum(amount_paise) AS total FROM finance_transactions WHERE owner=$1 AND date >= '2026-01-01' AND date < '2026-02-01'",
        [owner],
      )
    ).rows[0].total,
  );
  const sorted = [...times].sort((a, b) => a - b);
  const pct = (p: number) =>
    Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(3));
  console.log(
    JSON.stringify(
      {
        test: "One sequential store client. No HTTP, UI or authentication. Directly seeded synthetic rows.",
        platform: os.platform(),
        cpu: os.cpus()[0].model,
        logicalCPUs: os.cpus().length,
        reportedMemoryGiB: Math.round(os.totalmem() / 1024 ** 3),
        node: process.version,
        postgres: (await pool.query("show server_version")).rows[0]
          .server_version,
        sessions: 1,
        uniqueRows: seen.size,
        jan2026Paise: String(sum),
        pages: times.length,
        elapsedMs: Math.round(elapsed),
        pagesPerSecond: Number(((times.length * 1000) / elapsed).toFixed(1)),
        p50ms: pct(0.5),
        p95ms: pct(0.95),
        p99ms: pct(0.99),
        plan,
        samplesMs: times.map((t) => Number(t.toFixed(3))),
      },
      null,
      2,
    ),
  );
} finally {
  await pool.end();
}
