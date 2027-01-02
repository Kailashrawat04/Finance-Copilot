import type {
  Transaction,
  Account,
} from "../../../../lib/api-client-react/src/generated";
import {
  settings,
  type Books,
  type Journal,
} from "../../../../lib/finance/src/books";
import { createHash } from "node:crypto";
import { z } from "zod";
export class Problem extends Error {
  constructor(
    public status: number,
    text: string,
  ) {
    super(text);
  }
}
export function fail(code: number, msg: string): never {
  throw new Problem(code, msg);
}
export function label(s: string) {
  const name = s.trim();
  if (
    !name ||
    /[\u0000-\u001f\u007f]/.test(name) ||
    /(?:\d[ -]*){6,}|\b(?:otp|pin|cvv|password|passcode)\b/i.test(name)
  )
    fail(400, "Use a short label without credentials or long numbers.");
  return name;
}
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export function operation(
  path: string,
  method: string,
  body: unknown,
  key?: string,
) {
  const id =
    path === "/transactions" && method === "POST"
      ? (body as { id?: string })?.id
      : key;
  if (id === undefined) return;
  const k = method + ":" + path + ":" + z.uuid().parse(id);
  return {
    key: k,
    fingerprint: hash(
      JSON.stringify(body ?? {}, (_k, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.entries(v).sort(([a], [b]) => a.localeCompare(b)),
            )
          : v,
      ),
    ),
  };
}
export function touch(a: Account, delta = 0n) {
  const n = BigInt(a.balancePaise) + delta;
  if (n > 999999999999999n || n < -999999999999999n)
    fail(400, "Balance is outside the supported range.");
  a.balancePaise = String(n);
  a.updatedAt = new Date().toISOString();
  a.version++;
}
export function post(
  d: Books,
  action: Journal["action"],
  origin: string,
  accountId: string,
  delta: bigint,
  other: string,
  reason: string,
  reverses?: string,
) {
  if (!delta || accountId === other)
    fail(400, "The adjustment must be non-zero.");
  const j: Journal = {
    id: crypto.randomUUID(),
    action,
    origin,
    debit: delta > 0n ? accountId : other,
    credit: delta > 0n ? other : accountId,
    amountPaise: String(delta > 0n ? delta : -delta),
    currency: "INR",
    reason,
    reverses,
    at: new Date().toISOString(),
  };
  d.journal!.push(j);
  return j;
}
export function reverse(d: Books, j: Journal) {
  if (d.journal!.some((r) => r.reverses === j.id))
    fail(409, "Already reversed.");
  return post(
    d,
    "reversal",
    "undo:" + j.id,
    j.credit,
    BigInt(j.amountPaise),
    j.debit,
    "Reversed " + j.action,
    j.id,
  );
}
function transaction(d: Books, t: Transaction) {
  const amt = BigInt(t.amountPaise);
  return post(
    d,
    t.kind,
    "entry:" + t.id,
    t.accountId,
    t.kind === "income" || t.kind === "refund" ? amt : -amt,
    t.toAccountId ?? "system:" + t.kind,
    t.description,
  );
}
export function prepare(d: Books) {
  d.journal ??= [];
  if (!d.books) {
    d.books = settings();
    if (d.journal.length)
      fail(409, "Restore the settings snapshot before writing.");
    for (const a of d.accounts) opening(d, a);
    for (const t of d.transactions)
      if (t.status === "posted") transaction(d, t);
  }
  return d.books;
}
function opening(d: Books, a: Account) {
  if (BigInt(a.openingPaise))
    post(
      d,
      "opening",
      "open:" + a.id,
      a.id,
      BigInt(a.openingPaise),
      "system:equity",
      "Opening balance",
    );
}
export function drift(d: Books) {
  const sums = new Map<string, bigint>();
  for (const j of d.journal!) {
    const n = BigInt(j.amountPaise);
    sums.set(j.debit, (sums.get(j.debit) ?? 0n) + n);
    sums.set(j.credit, (sums.get(j.credit) ?? 0n) - n);
  }
  return d.accounts
    .map((a) => ({
      accountId: a.id,
      difference: String(BigInt(a.balancePaise) - (sums.get(a.id) ?? 0n)),
    }))
    .filter((x) => x.difference !== "0");
}
export function capture(d: Books) {
  const before = new Map(d.transactions.map((t) => [t.id, t.status]));
  const accounts = new Map(d.accounts.map((a) => [a.id, a.balancePaise]));
  return () => {
    for (const a of d.accounts) {
      if (!accounts.has(a.id)) opening(d, a);
      accounts.delete(a.id);
    }
    for (const [id, b] of accounts)
      if (BigInt(b))
        post(
          d,
          "closure",
          "close:" + id,
          id,
          -BigInt(b),
          "system:equity",
          "Closed unused account",
        );
    for (const t of d.transactions) {
      if (before.get(t.id) === t.status) continue;
      if (t.status === "posted") transaction(d, t);
      if (t.status === "void" && before.get(t.id) === "posted") {
        const prior =
          d.journal!.find((j) => j.origin === "entry:" + t.id) ??
          fail(409, "Posting missing.");
        reverse(d, prior);
      }
    }
    if (drift(d).length)
      fail(
        409,
        "Journal and balance disagree. Review the legacy differences in Audit before saving.",
      );
  };
}
