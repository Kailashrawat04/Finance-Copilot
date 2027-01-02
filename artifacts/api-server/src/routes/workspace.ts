import * as v from "../../../../lib/api-zod/src/generated";
import { z } from "zod";
import {
  today,
  categories,
  normalize,
} from "../../../../lib/finance/src/common";
import type {
  Books,
  View,
  Row,
  Batch,
  Connection,
} from "../../../../lib/finance/src/books";
import { fail, label, post, drift, reverse, touch } from "./ledger";
import { preview, commit, validConsent } from "./imports";
const missing = (): never => fail(404, "Record not found.");
const conflict = (
  why = "The record changed. Refresh the page and try again.",
): never => fail(409, why);
const ok = { ok: true };
export function workspace(
  d: Books,
  method: string,
  path: string,
  body: unknown,
  rows?: Row[],
  fixture = false,
) {
  const s = d.books!,
    now = new Date().toISOString(),
    id = () => crypto.randomUUID();
  const live = (accountId: string, version?: number) => {
    const a = d.accounts.find((a) => a.id === accountId) ?? missing();
    if (a.archived || a.status !== "manual")
      conflict("Choose an active manual account.");
    if (version !== undefined && version !== a.version) conflict();
    return a;
  };
  const route = method + " " + path;
  if (method !== "GET")
    s.batches = s.batches.filter(
      (b) => b.confirmed !== undefined || b.expiresAt > now,
    );
  if (route === "GET /workspace" || route === "GET /privacy") {
    const { imported, batches, ...rest } = s;
    const view: View = {
      ...rest,
      batches: batches
        .filter((b) => b.confirmed !== undefined || b.expiresAt > now)
        .map(({ rows, ...b }) => b),
      journal: d.journal!,
      drift: drift(d),
      revision: d.revision,
    };
    return route === "GET /workspace"
      ? view
      : {
          ...view,
          accounts: d.accounts,
          budgets: d.budgets,
          transactions: d.transactions,
        };
  }
  if (route === "POST /demo/seed" && fixture) {
    z.strictObject({}).parse(body ?? {});
    if (d.accounts.length || d.journal!.length)
      conflict("This demo already has accounts.");
    for (const [bankId, nickname, openingPaise] of [
      ["sbi", "SBI demo", "2000000"],
      ["hdfc", "HDFC demo", "500000"],
    ] as const)
      d.accounts.push({
        id: id(),
        type: "Savings",
        nickname,
        openingPaise,
        balancePaise: openingPaise,
        bankId,
        status: "manual",
        archived: false,
        currency: "INR",
        createdAt: now,
        updatedAt: now,
        version: 0,
      });
    d.budgets.push({
      month: today().slice(0, 7),
      category: "Travel",
      limitPaise: "125000",
    });
    return ok;
  }
  if (route === "POST /migration") {
    const b = v.ReviewLegacyBody.parse(body);
    if (d.revision !== b.revision) conflict();
    const delta = drift(d);
    if (!delta.length) conflict("No differences to approve.");
    for (const r of delta)
      post(
        d,
        "migration",
        "migration:" + r.accountId,
        r.accountId,
        BigInt(r.difference),
        "system:reconciliation",
        "Snapshot " + d.revision + " · " + label(b.reason),
      );
    return ok;
  }
  if (route === "POST /adjustments") {
    const b = v.CreateAdjustmentBody.parse(body);
    const a = live(b.accountId, b.version),
      delta = BigInt(b.deltaPaise);
    touch(a, delta);
    const j = post(
      d,
      "adjustment",
      "adjust:" + id(),
      a.id,
      delta,
      "system:reconciliation",
      label(b.reason),
    );
    return { journalId: j.id, revision: d.revision + 1 };
  }
  const parts = path.split("/"),
    key = parts[2] && z.uuid().parse(parts[2]);
  if (method === "POST" && /^\/adjustments\/[^/]+\/reverse$/.test(path)) {
    const b = v.ReverseAdjustmentBody.parse(body);
    const j =
      d.journal!.find((j) => j.action === "adjustment" && j.id === key) ??
      missing();
    const sign = j.debit === "system:reconciliation" ? 1n : -1n;
    touch(
      live(sign === 1n ? j.credit : j.debit, b.version),
      sign * BigInt(j.amountPaise),
    );
    return reverse(d, j);
  }
  if (route === "POST /connections") {
    const b = v.CreateConsentBody.parse(body);
    if (!b.agree) fail(400, "Confirm the sandbox scope first.");
    live(b.accountId);
    if (
      s.connections.some(
        (c) => c.accountId === b.accountId && !c.revokedAt && now < c.expiresAt,
      )
    )
      conflict("Sandbox access is already active.");
    const c: Connection = {
      id: id(),
      accountId: b.accountId,
      scope: "Read sample transactions",
      expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
    };
    s.connections.push(c);
    return c;
  }
  if (key && parts.length === 3 && parts[1] === "connections") {
    const c = s.connections.find((c) => c.id === key) ?? missing();
    if (method === "GET") return c;
    if (method === "DELETE") {
      c.revokedAt ??= now;
      for (const b of s.batches)
        if (b.connectionId === key && b.confirmed === undefined) b.rows = [];
      return ok;
    }
  }
  if (route === "POST /imports") {
    const b = v.StageImportBody.parse(body),
      a = live(b.accountId);
    if (b.connectionId) validConsent(d, b.connectionId, b.accountId);
    if (s.batches.filter((b) => b.confirmed === undefined).length >= 8)
      fail(429, "Discard a previous preview before staging another.");
    const batch: Batch = {
      id: id(),
      accountId: b.accountId,
      rows: rows!,
      expiresAt: new Date(Date.now() + 15 * 60000).toISOString(),
      version: a.version,
      format: b.format,
      connectionId: b.connectionId,
    };
    s.batches.push(preview(d, batch));
    return { id: batch.id };
  }
  if (key && parts[1] === "imports") {
    const b = s.batches.find((x) => x.id === key) ?? missing();
    if (method === "GET" && parts.length === 3) return preview(d, b);
    if (
      method === "DELETE" &&
      parts.length === 3 &&
      b.confirmed === undefined
    ) {
      s.batches = s.batches.filter((x) => x.id !== key);
      return ok;
    }
    if (method === "POST" && parts.length === 4 && parts[3] === "confirm")
      return commit(d, b, v.ConfirmImportBody.parse(body).version);
  }
  if (route === "POST /goals") {
    const b = v.CreateGoalBody.parse(body);
    if (b.deadline <= today()) fail(400, "Select a future deadline.");
    const goal = { ...b, id: id(), start: today(), name: label(b.name) };
    s.goals.push(goal);
    return goal;
  }
  if (key && parts[1] === "goals" && parts.length === 3) {
    const goal = s.goals.find((g) => g.id === key) ?? missing();
    if (method === "DELETE") {
      s.goals = s.goals.filter((g) => g.id !== key);
      return ok;
    }
    if (method === "PATCH") {
      const b = v.UpdateGoalBody.parse(body);
      if (b.revision !== d.revision) conflict();
      goal.saved = b.saved;
      return goal;
    }
  }
  if (route === "PUT /preferences") {
    Object.assign(s, v.UpdatePreferencesBody.parse(body));
    return ok;
  }
  if (route === "POST /reviews") {
    const b = v.ReviewInsightBody.parse(body);
    const t =
      d.transactions.find(
        (t) => t.id === b.id && t.status === "posted" && t.kind === "expense",
      ) ?? missing();
    if (b.type === "category" && b.decision === "confirmed") {
      if (!b.category || !categories.includes(b.category))
        return fail(400, "Choose an expense category.");
      t.category = b.category;
      s.rules["merchant:" + normalize(t.description)] = b.category;
    }
    s.reviews[b.type + ":" + b.id] = b.decision;
    return ok;
  }
  if (route === "POST /deletion") {
    if (!v.RequestErasureBody.parse(body).confirm)
      fail(400, "Confirm the deletion request.");
    s.deletion ??= id();
    return { reference: s.deletion };
  }
  if (route === "DELETE /deletion") {
    delete s.deletion;
    return ok;
  }
  return missing();
}
