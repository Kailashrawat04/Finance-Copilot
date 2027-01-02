import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { postgresStore } from "../lib/db/src/store";
import {
  dispatch,
  Problem,
  errorResponse,
} from "../artifacts/api-server/src/routes/finance";
import { configuredProvider } from "../artifacts/api-server/src/providers";
import {
  banks,
  search,
  mask,
  paise,
  money,
  involves,
  totals,
  spent,
  today,
} from "../lib/finance/src/common";
import { CreateAccountBody } from "../lib/api-zod/src/generated";
import type {
  Account,
  Dashboard,
  Transaction,
  Answer,
  NewAccount,
} from "../lib/api-client-react/src/generated";
import { existsSync } from "node:fs";
const engine = new PGlite(),
  db = drizzle(engine),
  store = postgresStore(db);
before(async () => {
  await migrate(db, { migrationsFolder: "lib/db/migrations" });
});
after(async () => {
  await engine.close();
});
const base: NewAccount = {
  nickname: "Daily",
  bankId: "sbi",
  type: "Savings",
  openingPaise: "10000001",
  currency: "INR",
  last4: "0001",
};
const req = (user: string, m: string, p: string, b?: unknown) =>
  dispatch(store, user, m, p, b);
const create = (user: string, extras: Partial<NewAccount> = {}) =>
  req(user, "POST", "/accounts", { ...base, ...extras }) as Promise<Account>;
const dash = (user: string) =>
  req(user, "GET", "/dashboard") as Promise<Dashboard>;
const denied = (p: Promise<unknown>, code: number) =>
  assert.rejects(p, (e) => errorResponse(e).status === code);
const date = today(),
  month = date.slice(0, 7);
const entry = (accountId: string, amountPaise = "101") => ({
  accountId,
  id: crypto.randomUUID(),
  kind: "expense",
  amountPaise,
  status: "posted",
  category: "Food",
  description: "Lunch",
  date,
});
test("Directory has 20 distinct banks, all manual, with checked assets or initials", () => {
  assert.equal(new Set(banks.map((b) => b.id)).size, 20);
  for (const b of banks) {
    assert(b.manual && !b.connectable);
    assert(CreateAccountBody.safeParse({ ...base, bankId: b.id }).success);
    assert(b.initials);
    if (b.logo) assert(existsSync("artifacts/finance-copilot/public" + b.logo));
  }
  assert.equal(search("SBI")[0].name, "State Bank of India");
  assert.equal(search("idfc first")[0].id, "idfc");
  assert.equal(search("no such bank").length, 0);
  assert.equal(search("PSB")[0].name, "Punjab & Sind Bank");
});
test("INR formatting, masking and exact decimal conversion", () => {
  assert.equal(money(paise("100000.01")), "₹1,00,000.01");
  assert.equal(paise("-0.10"), "-10");
  assert.equal(money(10n + 20n), "₹0.30");
  assert.equal(mask("0001"), "•••• 0001");
  assert.equal(mask("12345678"), "");
  for (const n of ["12.111", "2e3", "NaN", ""]) assert.throws(() => paise(n));
});
test("Strict validation refuses user identity, credentials, complete numbers and forged connection states", async () => {
  for (const extra of [
    { owner: "victim" },
    { userId: "victim" },
    { status: "connected" },
    { bankId: "test" },
    { last4: "1234567890" },
    { openingPaise: 0.11 },
    { notes: "OTP 1234" },
    { nickname: "1234 5678 9012" },
    { currency: "USD" },
  ])
    await denied(req("bad", "POST", "/accounts", { ...base, ...extra }), 400);
  assert.equal((await dash("bad")).accounts.length, 0);
  await denied(req("", "GET", "/dashboard"), 401);
  assert.equal(
    errorResponse(new Error("secret")).message.includes("secret"),
    false,
  );
});
test("Manual accounts, optimistic edit, archive, restore and safe deletion", async () => {
  const a = await create("owner");
  assert.equal(a.status, "manual");
  assert.equal(a.balancePaise, base.openingPaise);
  const path = "/accounts/" + a.id;
  await req("owner", "PATCH", path, {
    version: 0,
    balancePaise: "13",
    reason: "Reconcile cash",
    nickname: "Updated",
  });
  await denied(
    req("owner", "PATCH", path, { version: 0, balancePaise: "50" }),
    409,
  );
  assert.equal(
    ((await req("owner", "GET", path)) as Account).nickname,
    "Updated",
  );
  await req("owner", "POST", path + "/archive");
  assert.equal(totals(await dash("owner"), month).balance, 0n);
  await req("owner", "POST", path + "/restore");
  assert.equal(totals(await dash("owner"), month).balance, 13n);
  await req("owner", "DELETE", path);
  assert.equal((await dash("owner")).accounts.length, 0);
});
test("Cross-user reads, edits, deletion, archive and transfers are rejected", async () => {
  const a = await create("A"),
    b = await create("B");
  for (const m of ["GET", "DELETE", "PATCH"])
    await denied(
      req(
        "B",
        m,
        "/accounts/" + a.id,
        m === "PATCH" ? { version: 0, nickname: "No" } : undefined,
      ),
      404,
    );
  await denied(req("B", "POST", "/accounts/" + a.id + "/archive"), 404);
  await denied(
    req("A", "POST", "/transactions", {
      ...entry(a.id),
      kind: "transfer",
      category: "Transfer",
      toAccountId: b.id,
    }),
    404,
  );
  assert.equal((await dash("B")).accounts.length, 1);
  assert.equal((await dash("A")).accounts[0].balancePaise, base.openingPaise);
  await assert.rejects(
    engine.query(
      "INSERT INTO finance_transactions(owner,id,account_id,kind,status,amount_paise,category,description,date,created_at,source) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now(),$10)",
      [
        "B",
        crypto.randomUUID(),
        a.id,
        "expense",
        "posted",
        4,
        "Food",
        "Invalid",
        date,
        "manual",
      ],
    ),
    (e) => (e as { code: string }).code === "23503",
  );
});
test("Provider unavailable never creates a connection or permits fake imports", async () => {
  assert.equal(configuredProvider, null);
  const a = await create("offline");
  for (const op of ["connect", "sync", "disconnect"])
    await denied(req("offline", "POST", "/accounts/" + a.id + "/" + op), 404);
  await denied(
    req("offline", "POST", "/transactions", {
      ...entry(a.id),
      source: "provider",
    }),
    400,
  );
  const s = totals(await dash("offline"), month);
  assert.equal(s.connected, 0);
  assert.equal(s.manual, 1);
});
test("Transfers update both balances once, preserve history and exclude cash flow", async () => {
  const a = await create("T"),
    b = await create("T", { bankId: "axis", openingPaise: "0" });
  const tx = {
    ...entry(a.id),
    kind: "transfer",
    category: "Transfer",
    toAccountId: b.id,
  };
  for (let n = 0; n < 2; n++) await req("T", "POST", "/transactions", tx);
  const d = await dash("T"),
    s = totals(d, month);
  assert.equal(d.transactions.length, 1);
  assert.equal(s.balance, 10000001n);
  assert.equal(s.income, 0n);
  assert.equal(s.expenses, 0n);
  assert.equal(d.accounts.find((x) => x.id === b.id)?.balancePaise, "101");
  for (const id of [a.id, b.id])
    await denied(req("T", "DELETE", "/accounts/" + id), 409);
  await denied(req("A", "POST", "/transactions/" + tx.id + "/void"), 404);
  await req("T", "POST", "/transactions/" + tx.id + "/void");
  const after = await dash("T");
  assert.equal(after.transactions[0].status, "void");
  assert.equal(after.accounts.find((x) => x.id === b.id)?.balancePaise, "0");
  await denied(req("T", "DELETE", "/accounts/" + a.id), 409);
});
test("A rejected transfer cannot leave a partial debit", async () => {
  const a = await create("full"),
    b = await create("full", {
      bankId: "bob",
      openingPaise: "999999999999999",
    });
  await denied(
    req("full", "POST", "/transactions", {
      ...entry(a.id),
      kind: "transfer",
      category: "Transfer",
      toAccountId: b.id,
    }),
    400,
  );
  const d = await dash("full");
  assert.equal(d.transactions.length, 0);
  assert.equal(
    d.accounts.find((x) => x.id === a.id)?.balancePaise,
    base.openingPaise,
  );
});
test("Pending is excluded until posted, only once, and blocks archiving", async () => {
  const a = await create("P"),
    pending = { ...entry(a.id), status: "pending" };
  await req("P", "POST", "/transactions", pending);
  assert.equal(totals(await dash("P"), month).expenses, 0n);
  await denied(req("P", "POST", "/accounts/" + a.id + "/archive"), 409);
  const post = "/transactions/" + pending.id + "/post";
  await req("P", "POST", post);
  await denied(req("P", "POST", post), 409);
  assert.equal(totals(await dash("P"), month).expenses, 101n);
});
test("Posted income, refunds, spending, totals and budgets reconcile", async () => {
  const a = await create("C");
  for (const [kind, amount] of [
    ["expense", "15000"],
    ["refund", "200"],
    ["income", "30000"],
  ])
    await req("C", "POST", "/transactions", { ...entry(a.id, amount), kind });
  for (const limitPaise of ["10000", "20000"])
    await req("C", "PUT", "/budgets", { month, category: "Food", limitPaise });
  const d = await dash("C"),
    s = totals(d, month);
  assert.equal(s.income, 30000n);
  assert.equal(s.expenses, 14800n);
  assert.equal(s.net, 15200n);
  assert.equal(s.balance, 10015201n);
  assert.equal(spent(d, month, "Food"), 14800n);
  assert.equal(d.budgets.length, 1);
  assert.equal(d.budgets[0].limitPaise, "20000");
});
test("Assistant answers scoped balance, history, highest account, manual and missing-data questions", async () => {
  const s = await create("Q"),
    h = await create("Q", {
      bankId: "hdfc",
      nickname: "Work",
      openingPaise: "2000",
      type: "Salary",
    });
  await req("Q", "POST", "/transactions", entry(h.id));
  const ask = async (question: string) =>
    ((await req("Q", "POST", "/assistant", { question, month })) as Answer)
      .answer;
  assert.match(await ask("How much money do I have in SBI?"), /1,00,000.01/);
  assert.match(await ask("What is my total balance?"), /1,00,019.00/);
  assert.match(await ask("Show my HDFC transactions."), /Lunch/);
  assert.match(await ask("Which account has the highest balance?"), /Daily/);
  assert.match(
    await ask("Which accounts are manually managed?"),
    /manually entered/,
  );
  assert.match(
    await ask("How much did I spend from my savings account?"),
    /₹0.00/,
  );
  assert.match(
    await ask("How much money do I have in Axis Bank?"),
    /No matching/,
  );
  assert.match(await ask("Show SBI transactions"), /No transactions/);
});

test("Full names disambiguate SBI from Bank of India and missing account types stay missing", async () => {
  await create("names", { bankId: "sbi", type: "Salary", openingPaise: "100" });
  await create("names", { bankId: "boi", type: "Salary", openingPaise: "500" });
  const ask = async (question: string) =>
    ((await req("names", "POST", "/assistant", { question, month })) as Answer)
      .answer;
  assert.match(await ask("Balance in State Bank of India"), /₹1.00/);
  assert.match(await ask("Balance in my savings account"), /No matching/);
});
test("Assistant classification is optional, limited to generic words and cannot set monetary values", async () => {
  await create("classify");
  await req("classify", "PUT", "/preferences", {
    threshold: 80,
    ai: true,
    score: false,
  });
  let sent = "";
  const response = (await dispatch(
    store,
    "classify",
    "POST",
    "/assistant",
    { question: "Funds left for Daily at SBI, private@example.com", month },
    async (q) => {
      sent = q;
      return "balance";
    },
  )) as Answer;
  assert.equal(sent, "funds left");
  assert.match(response.answer, /1,00,000.01/);
});
