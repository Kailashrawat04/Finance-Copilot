import { and, or, eq, sql, gte, lte } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { Filters } from "../../../artifacts/api-server/src/routes/page";
import { entries as t, workspaces } from "./schema/finance";
export function pageQuery<T extends PgQueryResultHKT>(
  db: PgDatabase<T>,
  owner: string,
  { q, last, finish, limit }: Filters,
) {
  // One PostgreSQL snapshot gives a consistent revision even when the filtered page is empty.
  const page = db
    .select()
    .from(t)
    .where(
      and(
        eq(t.owner, owner),
        q.accountId
          ? or(eq(t.accountId, q.accountId), eq(t.toAccountId, q.accountId))
          : undefined,
        q.status ? eq(t.status, q.status) : undefined,
        q.kind ? eq(t.kind, q.kind) : undefined,
        q.category ? eq(t.category, q.category) : undefined,
        q.start ? gte(t.date, q.start) : undefined,
        q.end ? lte(t.date, q.end) : undefined,
        q.search
          ? sql`strpos(lower(${t.description}),lower(${q.search}))>0`
          : undefined,
        last
          ? sql`(${t.date},${t.createdAt},${t.id}) < (${last.date}::date,${last.time}::timestamptz,${last.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(
      sql`${t.date} DESC NULLS LAST,${t.createdAt} DESC NULLS LAST,${t.id} DESC NULLS LAST`,
    )
    .limit(limit + 1)
    .as("items");
  return db
    .select()
    .from(workspaces)
    .leftJoin(page, sql`true`)
    .where(eq(workspaces.owner, owner))
    .orderBy(
      sql`${page.date} DESC NULLS LAST,${page.createdAt} DESC NULLS LAST,${page.id} DESC NULLS LAST`,
    );
}
export async function readPage<T extends PgQueryResultHKT>(
  db: PgDatabase<T>,
  owner: string,
  filters: Filters,
) {
  const result = await pageQuery(db, owner, filters);
  const rows = result.flatMap((r) => (r.items ? [r.items] : []));
  const revision = result[0]?.finance_workspaces.revision ?? 0;
  const { finish } = filters;
  return finish(
    rows.map(({ owner, amountPaise, createdAt, toAccountId, ...e }) => ({
      ...e,
      amountPaise: String(amountPaise),
      createdAt: new Date(createdAt).toISOString(),
      toAccountId: toAccountId ?? undefined,
    })),
    revision,
  );
}
