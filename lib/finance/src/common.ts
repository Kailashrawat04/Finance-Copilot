import raw from "./directory.json";
import type {
  BankId,
  AccountType,
  Dashboard,
  Transaction,
  Account,
  Category,
} from "../../api-client-react/src/generated";
export const types: AccountType[] = [
  "Savings",
  "Current",
  "Salary",
  "Credit card",
  "Cash",
  "Other",
];
export const categories: Category[] = [
  "Food",
  "Travel",
  "Shopping",
  "Bills",
  "Housing",
  "Health",
  "Education",
  "Entertainment",
  "Other",
];
export const banks = raw.map((b) => ({
  ...b,
  id: b.id as BankId,
  logo: b.logo as string | null,
  types,
  manual: true,
  connectable: false,
}));
export type Bank = (typeof banks)[number];
export function bank(id: string) {
  return banks.find((b) => b.id === id)!;
}
export const normalize = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]/g, "");
export function search(term: string) {
  return banks.filter((b) =>
    [b.id, b.name, b.display, b.initials].some((s) =>
      normalize(s).includes(normalize(term)),
    ),
  );
}
export const unavailable =
  "Bank connection is not configured yet. You can add this account manually.";
export const mask = (digits?: string) =>
  digits && /^\d{4}$/.test(digits) ? "•••• " + digits : "";
const format = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});
export function money(n: bigint | string) {
  const value = BigInt(n),
    abs = value < 0n ? -value : value;
  return (
    (value < 0n ? "−" : "") +
    format.format(abs / 100n) +
    "." +
    String(abs % 100n).padStart(2, "0")
  );
}
export function rupees(s: string) {
  const b = BigInt(s);
  return (
    (b < 0n ? "-" : "") +
    ((b < 0n ? -b : b) / 100n).toString() +
    "." +
    String((b < 0n ? -b : b) % 100n).padStart(2, "0")
  );
}
export function paise(raw: string) {
  const match = /^(-?)(\d{1,13})(?:\.(\d{1,2}))?$/.exec(raw.trim());
  if (!match)
    throw Error("Enter an amount in rupees with up to two decimal places.");
  return String(BigInt(match[1] + match[2] + (match[3] || "").padEnd(2, "0")));
}
export const today = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export function empty(): Dashboard {
  return { accounts: [], transactions: [], budgets: [], revision: 0 };
}
export const involves = (t: Transaction, id: string) =>
  t.accountId === id || t.toAccountId === id;
export const byDate = (a: Transaction, b: Transaction) =>
  b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
export const sum = (list: Account[]) =>
  list.reduce((s, a) => s + BigInt(a.balancePaise), 0n);
export type Overview = Dashboard & {
  rollup?: {
    month: string;
    values: { kind: string; category: string; n: string }[];
    counts: Record<string, number>;
  };
};
export function totals(data: Dashboard, month: string) {
  const active = data.accounts.filter((a) => !a.archived);
  const monthly = data.transactions.filter(
    (t) => t.date.startsWith(month) && t.status === "posted",
  );
  const roll = (data as Overview).rollup;
  const amount = (kind: string) =>
    roll?.month === month
      ? roll.values.reduce(
          (n, v) => n + (v.kind === kind ? BigInt(v.n) : 0n),
          0n,
        )
      : monthly.reduce(
          (s, t) => s + (t.kind === kind ? BigInt(t.amountPaise) : 0n),
          0n,
        );
  const income = amount("income"),
    expenses = amount("expense") - amount("refund");
  return {
    active,
    balance: sum(active),
    connected: active.filter((a) => a.status === "connected").length,
    manual: active.filter((a) => a.status === "manual").length,
    income,
    refunds: amount("refund"),
    expenses,
    net: income - expenses,
  };
}
export function spent(data: Dashboard, month: string, category: Category) {
  const roll = (data as Overview).rollup;
  if (roll?.month === month)
    return roll.values.reduce(
      (n, v) =>
        v.category !== category
          ? n
          : n +
            BigInt(v.n) *
              (v.kind === "expense" ? 1n : v.kind === "refund" ? -1n : 0n),
      0n,
    );
  return data.transactions.reduce(
    (acc, t) =>
      t.status === "posted" &&
      t.date.startsWith(month) &&
      t.category === category
        ? acc +
          (t.kind === "expense" ? 1n : t.kind === "refund" ? -1n : 0n) *
            BigInt(t.amountPaise)
        : acc,
    0n,
  );
}
export const labels: Record<Account["status"], string> = {
  manual: "Manual",
  not_connected: "Not connected",
  connected: "Connected",
  connecting: "Connecting",
  connection_expired: "Connection expired",
  sync_failed: "Sync failed",
};
