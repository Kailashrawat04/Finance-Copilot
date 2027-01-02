import { test } from "node:test";
import assert from "node:assert/strict";
import {
  convert,
  forecast,
  findings,
  score,
} from "../lib/finance/src/insights";
import { empty } from "../lib/finance/src/common";
import { settings, type View } from "../lib/finance/src/books";
import type { Transaction } from "../lib/api-client-react/src/generated";
const view: View = { ...settings(), journal: [], drift: [], revision: 0 };
function entry(
  date: string,
  n = "1000",
  merchant = "Demo streaming",
): Transaction {
  return {
    kind: "expense",
    id: crypto.randomUUID(),
    status: "posted",
    source: "manual",
    category: "Other",
    accountId: "demo",
    description: merchant,
    amountPaise: n,
    date,
    createdAt: new Date(date).toISOString(),
  };
}
test("Review flags explain monthly charges, duplicate amounts, categories and outliers", () => {
  const d = empty();
  d.transactions = ["01", "02", "03", "03"].map((m) =>
    entry("2026-" + m + "-05"),
  );
  d.transactions.push(entry("2026-03-29", "8000", "Lunch"));
  const flags = findings(d, view);
  assert(flags.some((x) => x.type === "duplicate"));
  assert(flags.some((x) => x.type === "unusual"));
  assert(flags.some((x) => x.suggestion === "Food"));
  d.transactions.splice(3, 1);
  assert(findings(d, view).some((x) => x.type === "recurring"));
  assert.equal(score(d, { ...view, score: true }, "2026-03", flags), undefined);
});
test("Three complete months required, refunds offset spending and transfers do not change the forecast", () => {
  const d = empty(),
    date = "2026-04-02";
  d.transactions = [entry("2026-01-01"), entry("2026-03-01")];
  assert.equal(forecast(d, date), undefined);
  d.transactions.push(
    entry("2026-02-01"),
    { ...entry("2026-03-04", "1500"), kind: "refund" },
    { ...entry("2026-03-05", "50000"), kind: "transfer" },
  );
  assert.equal(forecast(d, date)?.net, -500n);
  assert.equal(forecast(d, date)?.expenses, 500n);
});
test("Manual FX conversion rounds ties symmetrically and rejects a zero quote", () => {
  assert.equal(convert(1n, 200n), "1");
  assert.equal(convert(-1n, 200n), "-1");
  assert.throws(() => convert(1n, 0n));
});
