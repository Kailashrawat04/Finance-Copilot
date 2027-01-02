import { parse } from "csv-parse/sync";
import { z } from "zod";
import {
  StageImportBody,
  CreateTransactionBody,
} from "../../../../lib/api-zod/src/generated";
import type { Batch, Row, Books } from "../../../../lib/finance/src/books";
import { byDate, paise, today } from "../../../../lib/finance/src/common";
import { fail, hash, label, touch } from "./ledger";
const header = "reference,date,kind,rupees,description,category";
export function example(date = today()) {
  return [
    header,
    "demo-order," + date + ",expense,1200.00,Travel ticket,Travel",
    "demo-return," + date + ",refund,200.00,Travel refund,Travel",
  ].join("\n");
}
export function parseRows(text: string): Row[] {
  if (!text || Buffer.byteLength(text) > 65536 || text.includes("\0"))
    fail(400, "Invalid statement size or encoding.");
  let lines: string[][];
  try {
    lines = parse(text, {
      bom: true,
      skip_empty_lines: true,
      trim: true,
      max_record_size: 512,
    });
  } catch {
    fail(400, "Invalid CSV layout. Use the sample columns.");
  }
  if (
    lines.shift()?.join(",") !== header ||
    lines.length < 1 ||
    lines.length > 200
  )
    fail(400, "Use the sample header and 1 to 200 rows.");
  const refs = new Set<string>();
  return lines.map(([ref, date, kind, value, description, category]) => {
    if (
      !/^[A-Za-z][A-Za-z0-9_-]{1,39}$/.test(ref) ||
      refs.has(ref) ||
      /\d{6}/.test(ref)
    )
      fail(
        400,
        "Use a unique short reference per row without account numbers.",
      );
    refs.add(ref);
    if (!/^\d{1,13}(\.\d{1,2})?$/.test(value) || /^[=+@-]/.test(description))
      fail(400, "Enter ordinary descriptions and positive rupee amounts.");
    const t = CreateTransactionBody.pick({
      date: true,
      kind: true,
      category: true,
      amountPaise: true,
      description: true,
    }).parse({
      date,
      kind,
      category,
      amountPaise: paise(value),
      description: label(description),
    });
    if (t.kind === "transfer" || t.category === "Transfer" || t.date > today())
      fail(
        400,
        "Only past or present income, expenses and refunds can be imported.",
      );
    return { ...t, kind: t.kind, ref, duplicate: false };
  });
}
export async function inspect(body: unknown): Promise<Row[]> {
  const b = StageImportBody.parse(body);
  if (b.format === "sample" || b.format === "sandbox") {
    if (
      b.content !== undefined ||
      (b.format === "sandbox") !== !!b.connectionId
    )
      fail(400, "Invalid sample source.");
    return parseRows(
      b.format === "sample"
        ? example()
        : header +
            "\nsandbox-stream,2025-01-01,expense,249.00,Demo streaming,Entertainment",
    );
  }
  if (!b.content || b.connectionId || !/^[A-Za-z0-9+/]+={0,2}$/.test(b.content))
    fail(400, "Expected a small CSV or PDF file.");
  const url = process.env.PARSER_URL;
  if (!url || !process.env.PARSER_TOKEN)
    fail(503, "File scanning is unavailable. Use the built-in sample.");
  try {
    const res = await fetch(new URL("/inspect/" + b.format, url), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers: { authorization: "Bearer " + process.env.PARSER_TOKEN },
      body: Buffer.from(b.content, "base64"),
    });
    if (res.status === 422)
      fail(
        422,
        "File rejected by inspection. Use only the supported statement layout.",
      );
    if (!res.ok) throw Error();
    return parseRows(await res.text());
  } catch (e) {
    if (e instanceof Error && "status" in e) throw e;
    return fail(503, "Statement inspection unavailable. No rows were saved.");
  }
}
function key(b: Batch, r: Row) {
  return b.accountId + ":" + r.ref;
}
function fingerprint(r: Row) {
  return hash(
    JSON.stringify([r.date, r.kind, r.amountPaise, r.description, r.category]),
  );
}
export function preview(d: Books, b: Batch) {
  if (b.confirmed !== undefined) return b;
  if (Date.parse(b.expiresAt) <= Date.now())
    fail(410, "Preview expired. Prepare a fresh statement.");
  if (b.connectionId) validConsent(d, b.connectionId, b.accountId);
  for (const r of b.rows) {
    const prior = d.books!.imported[key(b, r)];
    if (prior && prior.fingerprint !== fingerprint(r))
      fail(
        409,
        "A reference matches an earlier row with different details. Review the statement.",
      );
    r.duplicate = !!prior;
  }
  return b;
}
export function validConsent(d: Books, id: string, accountId: string) {
  const c =
    d.books!.connections.find(
      (c) => c.id === id && c.accountId === accountId,
    ) ?? fail(404, "Connection not found.");
  if (c.revokedAt || Date.parse(c.expiresAt) <= Date.now())
    fail(409, "This consent has expired or was revoked.");
  return c;
}
export function commit(d: Books, b: Batch, version: number) {
  if (b.version !== version) fail(409, "The preview has changed.");
  if (b.confirmed !== undefined) return { id: b.id, added: b.confirmed };
  const a =
    d.accounts.find((a) => a.id === b.accountId && !a.archived) ??
    fail(409, "Restore the account before importing.");
  preview(d, b);
  if (a.version !== version && b.rows.some((r) => !r.duplicate))
    fail(409, "The account has changed. Prepare and review a new preview.");
  let added = 0;
  for (const r of b.rows) {
    if (r.duplicate) continue;
    const id = crypto.randomUUID();
    touch(a, (r.kind === "expense" ? -1n : 1n) * BigInt(r.amountPaise));
    d.transactions.push({
      id,
      accountId: a.id,
      description: r.description,
      amountPaise: r.amountPaise,
      category: r.category,
      kind: r.kind,
      date: r.date,
      status: "posted",
      source: b.connectionId ? "sandbox" : "statement",
      createdAt: new Date().toISOString(),
    });
    d.books!.imported[key(b, r)] = { fingerprint: fingerprint(r), id };
    added++;
  }
  d.transactions.sort(byDate);
  if (b.connectionId)
    validConsent(d, b.connectionId, a.id).lastSync = new Date().toISOString();
  b.confirmed = added;
  b.rows = [];
  return { id: b.id, added };
}
