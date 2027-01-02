import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as lite } from "drizzle-orm/pglite";
import { migrate as migrateLite } from "drizzle-orm/pglite/migrator";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { postgresStore } from "../lib/db/src/store";
import {
  dispatch,
  errorResponse,
  type Store,
} from "../artifacts/api-server/src/routes/finance";
import { example, parseRows } from "../artifacts/api-server/src/routes/imports";
import { today, totals } from "../lib/finance/src/common";
import type { Dashboard } from "../lib/api-client-react/src/generated";
import type { View, Batch, Page } from "../lib/finance/src/books";
const url = process.env.TEST_DATABASE_URL,
  uid = () => crypto.randomUUID(),
  prefix = uid();
let inserts = 0;
const logger = {
  logQuery(q: string) {
    if (q.toLowerCase().startsWith('insert into "finance_transactions"'))
      inserts++;
  },
};
let store: Store,
  close: () => Promise<void>,
  query: (sql: string, args: unknown[]) => Promise<Record<string, unknown>[]>;
before(async () => {
  const opts = { migrationsFolder: "lib/db/migrations" };
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 12 }),
      db = drizzle(pool, { logger });
    await migrate(db, opts);
    store = postgresStore(db);
    query = async (s, a) => (await pool.query(s, a)).rows;
    close = () => pool.end();
  } else {
    const engine = new PGlite(),
      db = lite(engine, { logger });
    await migrateLite(db, opts);
    store = postgresStore(db);
    query = async (s, a) =>
      (await engine.query(s, a)).rows as Record<string, unknown>[];
    close = () => engine.close();
  }
  store.fixture = true;
});
after(async () => await close?.());
const call = <T = any>(
  u: string,
  m: string,
  p: string,
  b?: unknown,
  k?: string,
) => dispatch(store, prefix + u, m, p, b, undefined, k) as Promise<T>;
const dash = (u: string) => call<Dashboard>(u, "GET", "/dashboard");
const audit = (u: string) => call<View>(u, "GET", "/workspace");
const denied = (p: Promise<unknown>, status: number) =>
  assert.rejects(p, (e) => errorResponse(e).status === status);
async function seed(u: string) {
  await call(u, "POST", "/demo/seed", {});
  const d = await dash(u);
  return [
    d.accounts.find((a) => a.bankId === "sbi")!,
    d.accounts.find((a) => a.bankId === "hdfc")!,
  ];
}
const transfer = (from: string, to: string) => ({
  id: uid(),
  accountId: from,
  toAccountId: to,
  description: "Savings transfer",
  category: "Transfer",
  status: "posted",
  date: today(),
  kind: "transfer",
  amountPaise: "300000",
});
test("100 concurrent retries, repeated imports, correction and reversal reconcile to the paise", async () => {
  const u = "demo",
    [a, b] = await seed(u),
    t = transfer(a.id, b.id);
  const post = (body: unknown) => call(u, "POST", "/transactions", body);
  const results = await Promise.all(Array.from({ length: 100 }, () => post(t)));
  assert.equal(new Set(results.map((r) => r.id)).size, 1);
  await denied(post({ ...t, amountPaise: "1" }), 409);
  const d = await dash(u);
  assert.equal(d.transactions.length, 1);
  assert.equal(d.accounts.find((x) => x.id === a.id)?.balancePaise, "1700000");
  assert.equal(d.accounts.find((x) => x.id === b.id)?.balancePaise, "800000");
  const check = await query(
    "select debit,credit,amount_paise::text AS n from finance_journals where owner=$1 and action='transfer'",
    [prefix + u],
  );
  assert.deepEqual(check, [{ debit: b.id, credit: a.id, n: "300000" }]);
  const stage = () =>
    call(u, "POST", "/imports", { accountId: a.id, format: "sample" });
  const [p, q] = await Promise.all([stage(), stage()]);
  const confirm = (id: string) =>
    call(u, "POST", "/imports/" + id + "/confirm", { version: 1 });
  await denied(call("other", "GET", "/imports/" + p.id), 404);
  await denied(
    call("other", "POST", "/imports/" + p.id + "/confirm", { version: 1 }),
    404,
  );
  assert.equal((await confirm(p.id)).added, 2);
  assert.equal((await confirm(p.id)).added, 2);
  assert.equal((await confirm(q.id)).added, 0);
  const again = await stage();
  assert(
    (await call<Batch>(u, "GET", "/imports/" + again.id)).rows.every(
      (r) => r.duplicate,
    ),
  );
  await call(u, "POST", "/imports/" + again.id + "/confirm", { version: 3 });
  assert.equal(totals(await dash(u), today().slice(0, 7)).balance, 2400000n);
  const correction = {
    accountId: a.id,
    version: 3,
    currency: "INR",
    deltaPaise: "-5000",
    reason: "Cash counted",
  };
  const key = uid(),
    c = await call(u, "POST", "/adjustments", correction, key);
  assert.deepEqual(await call(u, "POST", "/adjustments", correction, key), c);
  await denied(
    call(u, "POST", "/adjustments", { ...correction, deltaPaise: "30" }, key),
    409,
  );
  const s = totals(await dash(u), today().slice(0, 7));
  assert.equal(s.balance, 2395000n);
  assert.equal(s.expenses, 100000n);
  assert.equal(s.income, 0n);
  assert.deepEqual((await audit(u)).drift, []);
  assert.equal((await call("other", "GET", "/privacy")).accounts.length, 0);
  await denied(
    call("other", "POST", "/adjustments/" + c.journalId + "/reverse", {
      version: 4,
    }),
    404,
  );
  await call(u, "POST", "/adjustments/" + c.journalId + "/reverse", {
    version: 4,
  });
  assert.equal(totals(await dash(u), today().slice(0, 7)).balance, 2400000n);
  await assert.rejects(
    query("DELETE FROM finance_journals WHERE owner=$1", [prefix + u]),
  );
});
test("50 competing transfers and a stale edit, reversal and archive race", async () => {
  const u = "race",
    [a, b] = await seed(u);
  const ts = Array.from({ length: 50 }, (_, i) =>
    i % 2 ? transfer(a.id, b.id) : transfer(b.id, a.id),
  );
  await Promise.all(ts.map((t) => call(u, "POST", "/transactions", t)));
  const v = await audit(u);
  assert.equal(v.journal.filter((j) => j.action === "transfer").length, 50);
  assert.deepEqual(v.drift, []);
  assert.equal(
    (await dash(u)).accounts.find((x) => x.id === a.id)?.balancePaise,
    a.openingPaise,
  );
  const race = await Promise.allSettled([
    call(u, "PATCH", "/accounts/" + a.id, { version: 0, nickname: "Invalid" }),
    call(u, "POST", "/transactions/" + ts[0].id + "/void", {}),
    call(u, "POST", "/accounts/" + a.id + "/archive", {}),
  ]);
  assert.equal(race[0].status, "rejected");
  assert.equal(race[2].status, "fulfilled");
  for (const x of race)
    if (x.status === "rejected")
      assert.equal(errorResponse(x.reason).status, 409);
  assert.deepEqual((await audit(u)).drift, []);
  assert.equal(
    (await dash(u)).accounts.reduce((n, a) => n + BigInt(a.balancePaise), 0n),
    2500000n,
  );
});
test("A revoked sandbox preview cannot post and cannot be read by another user", async () => {
  const u = "consent",
    [a] = await seed(u);
  const c = await call(u, "POST", "/connections", {
    accountId: a.id,
    agree: true,
  });
  await denied(call("other", "GET", "/connections/" + c.id), 404);
  const b = await call(u, "POST", "/imports", {
    format: "sandbox",
    connectionId: c.id,
    accountId: a.id,
  });
  await call(u, "DELETE", "/connections/" + c.id);
  await denied(
    call(u, "POST", "/imports/" + b.id + "/confirm", { version: 0 }),
    409,
  );
  assert.equal((await dash(u)).transactions.length, 0);
});
test("CSV references, formula rejection, malformed dates and unavailable scanner", async () => {
  const x = example();
  assert.equal(parseRows(x).length, 2);
  assert.throws(() => parseRows(x.replace("Travel ticket", "=formula")));
  assert.throws(() => parseRows(x.replace(today(), "2020-02-31")));
  assert.throws(() => parseRows(x.replace("demo-return", "demo-order")));
  assert.equal(
    parseRows(x + "\n" + x.split("\n")[1].replace("demo-order", "second"))
      .length,
    3,
  );
  const old = process.env.PARSER_URL;
  delete process.env.PARSER_URL;
  try {
    await denied(
      call("scan", "POST", "/imports", {
        accountId: uid(),
        format: "csv",
        content: Buffer.from(x).toString("base64"),
      }),
      503,
    );
  } finally {
    if (old) process.env.PARSER_URL = old;
  }
});
test("Signed cursor binds filters, snapshot revision and owner", async () => {
  const u = "pages",
    [a, b] = await seed(u);
  for (let i = 0; i < 5; i++)
    await call(u, "POST", "/transactions", transfer(a.id, b.id));
  const path = "/history?limit=3";
  const p = await call<Page>(u, "GET", path);
  assert.equal(p.items.length, 3);
  const next = path + "&cursor=" + p.next;
  const q = await call<Page>(u, "GET", next);
  assert.equal(new Set([...p.items, ...q.items].map((t) => t.id)).size, 5);
  await denied(call("other", "GET", next), 400);
  await denied(call(u, "GET", next + "&status=pending"), 400);
  await call(u, "POST", "/transactions", transfer(a.id, b.id));
  await denied(call(u, "GET", next), 409);
});
test("Legacy differences require approval and cannot be applied twice", async () => {
  const u = "old",
    [a] = await seed(u);
  await query("delete from finance_settings where owner=$1", [prefix + u]);
  await query(
    "insert into finance_settings(owner,data) select owner,$2::jsonb from finance_workspaces where owner=$1",
    [
      prefix + u,
      JSON.stringify((await import("../lib/finance/src/books")).settings()),
    ],
  );
  await query(
    "update finance_accounts set balance_paise=balance_paise+1 where owner=$1 and id=$2",
    [prefix + u, a.id],
  );
  const v = await audit(u);
  assert.equal(v.drift[0].difference, "1");
  await denied(
    call(u, "POST", "/goals", {
      name: "Test",
      deadline: "2099-01-01",
      target: "200",
      saved: "1",
    }),
    409,
  );
  await call(u, "POST", "/migration", {
    revision: v.revision,
    reason: "Verified cash receipt",
  });
  await denied(
    call(u, "POST", "/migration", {
      revision: v.revision,
      reason: "Verified cash receipt",
    }),
    409,
  );
  assert.deepEqual((await audit(u)).drift, []);
});
test("Goals track savings without posting money and classifier consent defaults off", async () => {
  const u = "goals",
    [a] = await seed(u);
  const goal = await call(u, "POST", "/goals", {
    name: "Trip",
    target: "30000",
    saved: "200",
    deadline: "2099-01-01",
  });
  const view = await audit(u);
  assert.equal(view.ai, false);
  await call(u, "PATCH", "/goals/" + goal.id, {
    revision: view.revision,
    saved: "300",
  });
  await denied(call("other", "DELETE", "/goals/" + goal.id), 404);
  assert.equal(
    (await dash(u)).accounts.find((x) => x.id === a.id)?.balancePaise,
    a.openingPaise,
  );
  await denied(
    call(u, "PATCH", "/accounts/" + a.id, { version: 0, balancePaise: "100" }),
    400,
  );
});
test("A 200-row preview commits in one transaction-table insert and keeps exact totals on the six-row dashboard", async () => {
  const u = "bulk",
    [a] = await seed(u);
  store.inspectFile = async () =>
    parseRows(
      [
        "reference,date,kind,rupees,description,category",
        ...Array.from({ length: 200 }, (_, i) =>
          ["ref-" + i, today(), "expense", "1.10", "Cafe", "Food"].join(","),
        ),
      ].join("\n"),
    );
  try {
    const staged = await call(u, "POST", "/imports", {
      accountId: a.id,
      format: "csv",
      content: "aA==",
    });
    inserts = 0;
    const result = await call(u, "POST", "/imports/" + staged.id + "/confirm", {
      version: 0,
    });
    assert.equal(result.added, 200);
    assert.equal(inserts, 1);
    const month = today().slice(0, 7);
    const overview = await call(u, "GET", "/overview?month=" + month);
    assert.equal(overview.transactions.length, 6);
    assert.equal(overview.rollup.counts[a.id], 200);
    assert.equal(totals(overview, month).expenses, 22000n);
    assert.equal(
      overview.accounts.find((x: { id: string }) => x.id === a.id).balancePaise,
      "1978000",
    );
  } finally {
    delete store.inspectFile;
  }
});
