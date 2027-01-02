// Local disposable PostgreSQL benchmark harness. No real identities or public binding.
import { createServer } from "node:http";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { postgresStore } from "../lib/db/src/store";
import {
  dispatch,
  errorResponse,
} from "../artifacts/api-server/src/routes/finance";
import type { Dashboard } from "../lib/api-client-react/src/generated";
import assert from "node:assert/strict";
import { today } from "../lib/finance/src/common";
const token = process.env.LOAD_TOKEN,
  dbUrl = process.env.TEST_DATABASE_URL;
if (
  !dbUrl ||
  !["127.0.0.1", "localhost"].includes(new URL(dbUrl).hostname) ||
  !token ||
  token.length < 24
)
  throw Error("Set a local TEST_DATABASE_URL and a temporary LOAD_TOKEN");
const pool = new pg.Pool({
    connectionString: dbUrl,
    max: 12,
    statement_timeout: 15000,
  }),
  db = drizzle(pool);
await migrate(db, { migrationsFolder: "lib/db/migrations" });
const store = postgresStore(db);
store.fixture = true;
const runId = crypto.randomUUID(),
  count = Number(process.env.FIXTURES || 100);
assert(Number.isInteger(count) && count > 0 && count <= 500);
const users = new Map<number, { owner: string; a: string; b: string }>();
for (let i = 1; i <= count; i += 8) {
  await Promise.all(
    Array.from({ length: Math.min(8, count + 1 - i) }, async (_, offset) => {
      const n = i + offset,
        owner = runId + "-" + n;
      await dispatch(store, owner, "POST", "/demo/seed", {});
      const { accounts } = (await dispatch(
        store,
        owner,
        "GET",
        "/dashboard",
      )) as Dashboard;
      users.set(n, { owner, a: accounts[0].id, b: accounts[1].id });
    }),
  );
}
const server = createServer(async (req, res) => {
  const user = users.get(Number(req.headers["x-fixture"]));
  if (
    !user ||
    req.headers.authorization !== "Bearer " + token ||
    req.url !== "/test" ||
    !["GET", "POST"].includes(req.method!)
  ) {
    res.writeHead(403).end();
    return;
  }
  try {
    if (req.method === "GET")
      await dispatch(store, user.owner, "GET", "/history?limit=30");
    else
      await dispatch(store, user.owner, "POST", "/transactions", {
        id: crypto.randomUUID(),
        accountId: user.a,
        toAccountId: user.b,
        amountPaise: "1",
        status: "posted",
        category: "Transfer",
        kind: "transfer",
        description: "Fixture",
        date: today(),
      });
    res.writeHead(204).end();
  } catch (e) {
    res.writeHead(errorResponse(e).status).end();
  }
});
if (process.argv.includes("--smoke")) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  const timings: { GET: number[]; POST: number[] } = { GET: [], POST: [] },
    start = performance.now();
  let failures = 0;
  await Promise.all(
    Array.from(users.keys(), async (n) => {
      for (let i = 0; i < 5; i++) {
        const method = (n + i) % 5 === 0 ? "POST" : "GET",
          t = performance.now();
        const r = await fetch("http://127.0.0.1:" + address.port + "/test", {
          method,
          headers: { Authorization: "Bearer " + token, "X-Fixture": String(n) },
        });
        timings[method].push(performance.now() - t);
        if (r.status !== 204) failures++;
      }
    }),
  );
  const elapsedMs = performance.now() - start;
  const summary = (a: number[]) => {
    const sorted = a.slice().sort((a, b) => a - b);
    const pct = (n: number) =>
      Math.round(sorted[Math.ceil(n * a.length) - 1] * 10) / 10;
    return {
      requests: a.length,
      p50: pct(0.5),
      p95: pct(0.95),
      p99: pct(0.99),
    };
  };
  const reconciled = await pool.query(
    `SELECT owner FROM finance_accounts WHERE owner LIKE $1 GROUP BY owner HAVING sum(balance_paise)=2500000 AND count(*)=2 AND sum(version)=2`,
    [runId + "-%"],
  );
  const checked = await pool.query(
    `SELECT count(distinct owner)::integer AS owners,count(*)::integer AS moves FROM finance_journals WHERE owner LIKE $1 AND action='transfer'`,
    [runId + "-%"],
  );
  assert.equal(reconciled.rowCount, count);
  assert.equal(checked.rows[0].owners, count);
  assert.equal(checked.rows[0].moves, count);
  assert.equal(failures, 0);
  console.log(
    JSON.stringify(
      {
        test: "Short local HTTP fixture, one process, 12 pool connections. No Clerk, TLS or Express middleware.",
        users: count,
        operationsPerUser: 5,
        elapsedMs,
        requestsPerSecond: Math.round((count * 5000) / elapsedMs),
        readsMs: summary(timings.GET),
        writesMs: summary(timings.POST),
        failures,
        reconciled: reconciled.rowCount,
        transfers: checked.rows[0].moves,
        timings,
      },
      null,
      2,
    ),
  );
  server.close();
  await pool.end();
} else {
  server.listen(4132, "127.0.0.1", () =>
    console.log("Ready for local k6 fixtures", count),
  );
  process.on("SIGINT", () => server.close(() => pool.end()));
}
