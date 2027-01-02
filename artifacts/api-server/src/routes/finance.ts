import * as v from "../../../../lib/api-zod/src/generated";
import { ZodError, z } from "zod";
import type {
  Account,
  Dashboard,
  Transaction,
} from "../../../../lib/api-client-react/src/generated";
import { today, involves, byDate } from "../../../../lib/finance/src/common";
import { answer, type Classifier } from "./assistant";

import {
  fail,
  Problem,
  prepare,
  capture,
  post,
  operation,
  label as text,
  touch,
} from "./ledger";
import { workspace } from "./workspace";
import { inspect } from "./imports";
import { memoryPage, parseFilters, type Filters } from "./page";
import type { Books, Page } from "../../../../lib/finance/src/books";
export { fail, Problem };
const missing = (): never => fail(404, "Record not found.");
const conflict = (s: string): never => fail(409, s);
export type Store = {
  run: (
    owner: string,
    write: boolean,
    work: (d: Books) => unknown,
    op?: ReturnType<typeof operation>,
    overviewMonth?: string,
  ) => Promise<unknown>;
  history?: (owner: string, q: Filters) => Promise<Page>;
  fixture?: boolean;
  inspectFile?: (
    input: unknown,
  ) => Promise<import("../../../../lib/finance/src/books").Row[]>;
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
  requestId?: string,
) {
  if (!owner) fail(401, "Sign in to continue.");
  if (method === "POST" && path === "/assistant") {
    const input = v.AskAssistantBody.parse(body);
    input.question = text(input.question);
    const d = (await store.run(owner, false, (data) => data)) as Dashboard;
    return answer(d, input, (d as Books).books?.ai ? classify : undefined);
  }
  const [base, raw] = path.split("?");
  if (
    method === "GET" &&
    (base === "/history" || (base === "/transactions" && raw !== undefined))
  ) {
    const filters = parseFilters(owner, raw ?? "");
    return store.history
      ? store.history(owner, filters)
      : store.run(owner, false, (d) =>
          memoryPage(d.transactions, d.revision, filters),
        );
  }
  if (method === "GET" && base === "/overview") {
    const month = z
      .string()
      .regex(/^20[0-9]{2}-(0[1-9]|1[0-2])$/)
      .parse(new URLSearchParams(raw).get("month"));
    return store.run(
      owner,
      false,
      ({ revision, accounts, transactions, budgets, ...rest }) => ({
        revision,
        accounts,
        transactions,
        budgets,
        rollup: (rest as import("../../../../lib/finance/src/common").Overview)
          .rollup,
      }),
      undefined,
      month,
    );
  }
  path = base;
  const write = method !== "GET";
  const op = write ? operation(path, method, body, requestId) : undefined;
  const rows =
    path === "/imports" && method === "POST"
      ? await (async () => {
          const b = v.StageImportBody.parse(body);
          return store.inspectFile && ["csv", "pdf"].includes(b.format)
            ? store.inspectFile(b)
            : inspect(b);
        })()
      : undefined;
  return store.run(
    owner,
    write,
    (d) => {
      if (op && d.receipts?.[op.key]) {
        const prev = d.receipts[op.key];
        if (prev.fingerprint !== op.fingerprint) conflict("Request ID reused.");
        return prev.result;
      }
      if (write || !["/dashboard", "/accounts", "/transactions"].includes(path))
        prepare(d);
      const finalize = write ? capture(d) : undefined;
      const result = run(d);
      finalize?.();
      if (op && d.receipts)
        d.receipts[op.key] = {
          fingerprint: op.fingerprint,
          result: structuredClone(result),
        };
      return result;
    },
    op,
  );
  function run(d: Books): unknown {
    const now = new Date().toISOString();
    if (method === "GET") {
      noBody.parse(body ?? {});
      if (path === "/dashboard")
        return {
          revision: d.revision,
          accounts: d.accounts,
          transactions: d.transactions,
          budgets: d.budgets,
        };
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
        if (
          b.balancePaise !== undefined &&
          BigInt(b.balancePaise) !== BigInt(a.balancePaise)
        ) {
          if (!b.reason)
            return fail(400, "A reason is required to correct a balance.");
          const delta = BigInt(b.balancePaise) - BigInt(a.balancePaise);
          post(
            d,
            "adjustment",
            "adjust:" + crypto.randomUUID(),
            a.id,
            delta,
            "system:reconciliation",
            text(b.reason),
          );
          a.balancePaise = String(BigInt(b.balancePaise));
        }
        touch(a);
        return a;
      }
      noBody.parse(body ?? {});
      if (method === "GET" && !route[2]) return a;
      if (method === "DELETE" && !route[2]) {
        if (
          a.status !== "manual" ||
          d.books!.connections.some((c) => c.accountId === id) ||
          d.books!.batches.some((b) => b.accountId === id) ||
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
      if (t.status === "void") conflict("This entry cannot be changed.");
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
    return workspace(d, method, path, body, rows, store.fixture);
  }
}
