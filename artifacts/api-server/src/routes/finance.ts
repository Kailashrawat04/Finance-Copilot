import * as v from "../../../../lib/api-zod/src/generated";
import { ZodError, z } from "zod";
import type {
  Account,
  Dashboard,
  Transaction,
} from "../../../../lib/api-client-react/src/generated";
import { today, involves, byDate } from "../../../../lib/finance/src/common";
import { answer, type Classifier } from "./assistant";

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
const missing = (): never => fail(404, "Record not found.");
const conflict = (s: string): never => fail(409, s);
export type Store = {
  run: (
    owner: string,
    write: boolean,
    work: (d: Dashboard) => unknown,
  ) => Promise<unknown>;
};
export function errorResponse(e: unknown) {
  if (e instanceof Problem) return { status: e.status, message: e.message };
  if (e instanceof ZodError)
    return {
      status: 400,
      message: "Check the fields, amounts and last four digits.",
    };
  return {
    status: 500,
    message: "Could not complete the request. Please try again.",
  };
}
function text(s: string) {
  const t = s.trim();
  if (
    !t ||
    /[\u0000-\u001f\u007f]/.test(t) ||
    /(?:\d[ -]*){6,}|\b(?:otp|pin|cvv|password|passcode)\b/i.test(t)
  )
    fail(400, "Use a short label without payment credentials or long numbers.");
  return t;
}
function touch(a: Account, delta = 0n) {
  const n = BigInt(a.balancePaise) + delta;
  if (n > 999999999999999n || n < -999999999999999n)
    fail(400, "Balance is outside the supported range.");
  a.balancePaise = String(n);
  a.updatedAt = new Date().toISOString();
  a.version++;
}
function apply(d: Dashboard, t: Transaction, sign: bigint) {
  const from = account(d, t.accountId, true);
  const n = BigInt(t.amountPaise) * sign;
  touch(from, t.kind === "income" || t.kind === "refund" ? n : -n);
  if (t.kind === "transfer") touch(account(d, t.toAccountId!, true), n);
}
function account(d: Dashboard, id: string, editable = false) {
  const a = d.accounts.find((a) => a.id === id) ?? missing();
  if (editable && (a.archived || a.status !== "manual"))
    conflict("Only active manual accounts can be edited.");
  return a;
}
const noBody = z.strictObject({});
export async function dispatch(
  store: Store,
  owner: string,
  method: string,
  path: string,
  body?: unknown,
  classify?: Classifier,
) {
  if (!owner) fail(401, "Sign in to continue.");
  if (method === "POST" && path === "/assistant") {
    const input = v.AskAssistantBody.parse(body);
    input.question = text(input.question);
    const d = (await store.run(owner, false, (data) => data)) as Dashboard;
    return answer(d, input, classify);
  }
  return store.run(owner, method !== "GET", (d) => {
    const now = new Date().toISOString();
    if (method === "GET") {
      noBody.parse(body ?? {});
      if (path === "/dashboard") return d;
      if (path === "/accounts") return d.accounts;
      if (path === "/transactions") return d.transactions;
    }
    if (method === "POST" && path === "/accounts") {
      const b = v.CreateAccountBody.parse(body);
      b.nickname = text(b.nickname);
      if (b.notes) b.notes = text(b.notes);
      if (
        d.accounts.some(
          (a) =>
            a.bankId === b.bankId &&
            a.nickname.toLowerCase() === b.nickname.toLowerCase(),
        )
      )
        conflict("Choose a different nickname for this bank.");
      const a: Account = {
        ...b,
        id: crypto.randomUUID(),
        balancePaise: b.openingPaise,
        createdAt: now,
        updatedAt: now,
        version: 0,
        status: "manual",
        archived: false,
      };
      d.accounts.unshift(a);
      return a;
    }
    const route = /^\/accounts\/([^/]+)(?:\/(archive|restore))?$/.exec(path);
    if (route) {
      const { id } = v.GetAccountParams.parse({ id: route[1] });
      const a = account(d, id);
      if (method === "PATCH" && !route[2]) {
        account(d, id, true);
        const b = v.EditAccountBody.parse(body);
        if (a.version !== b.version)
          conflict(
            "This account has changed. Refresh and review before saving.",
          );
        if (b.nickname !== undefined) {
          const name = text(b.nickname);
          if (
            d.accounts.some(
              (x) =>
                x.id !== id &&
                x.bankId === a.bankId &&
                x.nickname.toLowerCase() === name.toLowerCase(),
            )
          )
            conflict("Choose a different nickname for this bank.");
          a.nickname = name;
        }
        if (b.notes !== undefined) a.notes = b.notes ? text(b.notes) : "";
        if (b.balancePaise !== undefined)
          a.balancePaise = String(BigInt(b.balancePaise));
        touch(a);
        return a;
      }
      noBody.parse(body ?? {});
      if (method === "GET" && !route[2]) return a;
      if (method === "DELETE" && !route[2]) {
        if (
          a.status !== "manual" ||
          d.transactions.some((t) => involves(t, id))
        )
          conflict("This account has transaction history. Archive it instead.");
        d.accounts = d.accounts.filter((x) => x.id !== id);
        return { ok: true };
      }
      if (method === "POST" && route[2]) {
        if (
          d.transactions.some((t) => involves(t, id) && t.status === "pending")
        )
          conflict("Post or void pending transactions first.");
        a.archived = route[2] === "archive";
        touch(a);
        return a;
      }
    }
    if (method === "POST" && path === "/transactions") {
      const b = v.CreateTransactionBody.parse(body);
      b.description = text(b.description);
      const prior = d.transactions.find((t) => t.id === b.id);
      if (prior) {
        if (
          !Object.entries(b).every(
            ([k, value]) => prior[k as keyof Transaction] === value,
          )
        )
          conflict("Transaction identifier already used.");
        return prior;
      }
      if (b.date > today()) fail(400, "Choose today or an earlier date.");
      account(d, b.accountId, true);
      if (b.kind === "transfer") {
        if (
          !b.toAccountId ||
          b.toAccountId === b.accountId ||
          b.category !== "Transfer"
        )
          fail(400, "Select a different destination account for the transfer.");
        account(d, b.toAccountId, true);
      } else if (b.toAccountId || b.category === "Transfer")
        fail(400, "Choose a valid transaction category.");
      const t: Transaction = { ...b, createdAt: now, source: "manual" };
      if (t.status === "posted") apply(d, t, 1n);
      d.transactions.unshift(t);
      d.transactions.sort(byDate);
      return t;
    }
    const action = /^\/transactions\/([^/]+)\/(post|void)$/.exec(path);
    if (method === "POST" && action) {
      noBody.parse(body ?? {});
      const { id } = v.PostTransactionParams.parse({ id: action[1] });
      const t = d.transactions.find((t) => t.id === id) ?? missing();
      if (t.source !== "manual" || t.status === "void")
        conflict("This entry cannot be changed.");
      if (action[2] === "post") {
        if (t.status !== "pending") conflict("Transaction already posted.");
        apply(d, t, 1n);
        t.status = "posted";
      } else {
        if (t.status === "posted") apply(d, t, -1n);
        t.status = "void";
      }
      return t;
    }
    if (method === "PUT" && path === "/budgets") {
      const b = v.SetBudgetBody.parse(body);
      if (["Transfer", "Salary"].includes(b.category))
        fail(400, "Choose a spending category.");
      d.budgets = d.budgets.filter(
        (x) => x.month !== b.month || x.category !== b.category,
      );
      d.budgets.push(b);
      return b;
    }
    return missing();
  });
}
