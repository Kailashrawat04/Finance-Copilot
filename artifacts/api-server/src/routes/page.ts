import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { ReadHistoryQueryParams } from "../../../../lib/api-zod/src/generated";
import { fail } from "./ledger";
import { z } from "zod";
import type { Transaction } from "../../../../lib/api-client-react/src/generated";
const secret = process.env.CURSOR_SECRET || randomBytes(32);
export function parseFilters(owner: string, raw: string) {
  const params = new URLSearchParams(raw);
  const { cursor, ...q } = ReadHistoryQueryParams.strict().parse({
    ...Object.fromEntries(params),
    limit: Number(params.get("limit") ?? 30),
  });
  if ((q.search?.length ?? 0) > 80 || (q.start && q.end && q.start > q.end))
    fail(400, "Invalid search range.");
  const sign = (v: string) =>
    createHmac("sha256", secret)
      .update(JSON.stringify([owner, q, v]))
      .digest();
  let last:
    { revision: number; date: string; time: string; id: string } | undefined;
  if (cursor) {
    const [payload, sig, ...more] = cursor.split(".");
    const mac = Buffer.from(sig ?? "", "base64url");
    if (
      more.length ||
      !payload ||
      payload.length > 400 ||
      mac.length !== 32 ||
      !timingSafeEqual(mac, sign(payload))
    )
      fail(400, "Invalid or expired page. Refresh the list.");
    last = z
      .strictObject({
        revision: z.int(),
        date: z.iso.date(),
        time: z.iso.datetime(),
        id: z.uuid(),
      })
      .parse(JSON.parse(Buffer.from(payload, "base64url").toString()));
  }
  return {
    q,
    last,
    limit: q.limit!,
    finish: (rows: Transaction[], revision: number) => {
      if (last && last.revision !== revision)
        fail(409, "Activity changed. Reload from the first page.");
      const items = rows.slice(0, q.limit!),
        t = items.at(-1);
      let next: string | undefined;
      if (t && rows.length > items.length) {
        const payload = Buffer.from(
          JSON.stringify({
            revision,
            date: t.date,
            time: t.createdAt,
            id: t.id,
          }),
        ).toString("base64url");
        next = payload + "." + sign(payload).toString("base64url");
      }
      return { items, revision, next };
    },
  };
}
export type Filters = ReturnType<typeof parseFilters>;
export function memoryPage(
  rows: Transaction[],
  revision: number,
  { q, last, finish }: Filters,
) {
  const filtered = rows.filter(
    (t) =>
      (!q.accountId || [t.accountId, t.toAccountId].includes(q.accountId)) &&
      (!q.status || q.status === t.status) &&
      (!q.kind || q.kind === t.kind) &&
      (!q.category || q.category === t.category) &&
      (!q.search ||
        t.description.toLowerCase().includes(q.search.toLowerCase())) &&
      (!q.start || q.start <= t.date) &&
      (!q.end || q.end >= t.date) &&
      (!last || t.date + t.createdAt + t.id < last.date + last.time + last.id),
  );
  return finish(
    filtered.sort((a, b) =>
      (b.date + b.createdAt + b.id).localeCompare(a.date + a.createdAt + a.id),
    ),
    revision,
  );
}
