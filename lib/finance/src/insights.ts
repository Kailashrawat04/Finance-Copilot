import { normalize, spent, today, totals } from "./common";
import type {
  Category,
  Dashboard,
  Transaction,
} from "../../api-client-react/src/generated";
import type { View, Goal } from "./books";
export type Finding = {
  type: "recurring" | "duplicate" | "category" | "unusual";
  row: Transaction;
  detail: string;
  suggestion?: Category;
};
export function findings(d: Dashboard, v: View) {
  const flags: Finding[] = [],
    merchants = new Map<string, Transaction[]>(),
    groups = new Map<string, Transaction[]>(),
    similar = new Set<string>();
  const add = (f: Finding) => flags.push(f);
  for (const t of d.transactions
    .filter((x) => x.kind === "expense" && x.status === "posted")
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    )) {
    const key = normalize(t.description),
      pair = [t.accountId, key, t.amountPaise, t.date].join("/");
    if (similar.has(pair))
      add({
        type: "duplicate",
        row: t,
        detail: "Same account, date, amount and merchant. Check both receipts.",
      });
    similar.add(pair);
    const group = groups.get(t.category) ?? [];
    if (
      group.length >= 3 &&
      BigInt(t.amountPaise) * BigInt(group.length) >
        group.reduce((n, r) => n + BigInt(r.amountPaise), 0n) * 3n
    )
      add({
        type: "unusual",
        row: t,
        detail:
          "More than 3× the average of the previous " +
          group.length +
          " " +
          t.category +
          " expenses.",
      });
    groups.set(t.category, [...group.slice(-11), t]);
    const mk = key + ":" + t.amountPaise,
      prev = merchants.get(mk) ?? [];
    prev.push(t);
    merchants.set(mk, prev);
    const rule = v.rules["merchant:" + key];
    const suggestion =
      rule ??
      (/metro|flight|ticket|taxi/.test(key)
        ? "Travel"
        : /cafe|food|lunch|pizza/.test(key)
          ? "Food"
          : /stream|cinema/.test(key)
            ? "Entertainment"
            : /electric|broadband/.test(key)
              ? "Bills"
              : undefined);
    if (t.category === "Other" && suggestion && suggestion !== "Other")
      add({
        type: "category",
        row: t,
        suggestion,
        detail: rule
          ? "Based on your previous correction."
          : "Merchant keyword match. Check before accepting.",
      });
  }
  for (const group of merchants.values()) {
    const last = group.slice(-3);
    if (
      last.length === 3 &&
      last.slice(1).every((t, i) => {
        const days = (Date.parse(t.date) - Date.parse(last[i].date)) / 86400000;
        return days >= 26 && days <= 35;
      })
    )
      add({
        type: "recurring",
        row: last[2],
        detail: "Three equal charges 26–35 days apart. Possible subscription.",
      });
  }
  return flags.reverse();
}
export const onTrack = (g: Goal, date = today()) =>
  BigInt(g.saved) * BigInt(Date.parse(g.deadline) - Date.parse(g.start)) >=
  BigInt(g.target) *
    BigInt(
      Math.max(
        0,
        Date.parse(date < g.deadline ? date : g.deadline) - Date.parse(g.start),
      ),
    );
export function score(d: Dashboard, v: View, month: string, flags: Finding[]) {
  const budgets = d.budgets.filter((b) => b.month === month);
  if (!v.score || !flags.length || !v.goals.length || !budgets.length) return;
  const rates = [
    budgets.filter((b) => spent(d, month, b.category) <= BigInt(b.limitPaise))
      .length / budgets.length,
    v.goals.filter((g) => onTrack(g)).length / v.goals.length,
    flags.filter((f) => v.reviews[f.type + ":" + f.row.id]).length /
      flags.length,
  ];
  return Math.round((rates.reduce((a, b) => a + b, 0) * 100) / 3);
}
export function forecast(d: Dashboard, date = today()) {
  const [y, m] = date.split("-").map(Number);
  const past = Array.from({ length: 3 }, (_, i) =>
    new Date(Date.UTC(y, m - i - 2, 1)).toISOString().slice(0, 7),
  );
  if (
    past.some(
      (month) =>
        !d.transactions.some(
          (t) =>
            t.date.startsWith(month) &&
            t.status === "posted" &&
            t.kind !== "transfer",
        ),
    )
  )
    return;
  const periods = past.map((month) => totals(d, month)),
    net = periods
      .map((p) => p.net)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    min: net[0],
    max: net[2],
    net: net.reduce((a, b) => a + b, 0n) / 3n,
    expenses: periods.reduce((a, b) => a + b.expenses, 0n) / 3n,
    months: past,
  };
}
// Quote is paise per major foreign unit. Round half away from zero.
export function convert(n: bigint, quote: bigint) {
  if (quote <= 0n) throw Error("Enter a positive rate.");
  const v = ((n < 0n ? -n : n) * 100n + quote / 2n) / quote;
  return (n < 0n ? -v : v).toString();
}
