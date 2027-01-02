import { and, eq, desc, asc, sql, inArray, gte, lt } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import {
  workspaces,
  accounts,
  entries,
  budgets,
  journals,
  books,
  receipts,
  outbox,
} from "./schema/finance";
import type { Store } from "../../../artifacts/api-server/src/routes/finance";
import type { Books } from "../../finance/src/books";
import { fail } from "../../../artifacts/api-server/src/routes/ledger";
import { readPage } from "./history";

const iso = (s: string) => new Date(s).toISOString();
// Serialize a user's writes on a single row, including transfers and pending→posted transitions.
export function postgresStore<T extends PgQueryResultHKT>(
  db: PgDatabase<T>,
): Store {
  return {
    history: (owner, query) => readPage(db, owner, query),
    async run(owner, write, work, op, month) {
      return db.transaction(async (tx) => {
        if (write)
          await tx.insert(workspaces).values({ owner }).onConflictDoNothing();
        const [state] = await tx
          .select()
          .from(workspaces)
          .where(eq(workspaces.owner, owner))
          .for(write ? "update" : "share");
        if (!state)
          return work({
            revision: 0,
            accounts: [],
            transactions: [],
            budgets: [],
          });
        if (op) {
          const [prior] = await tx
            .select()
            .from(receipts)
            .where(and(eq(receipts.owner, owner), eq(receipts.key, op.key)));
          if (prior) {
            if (prior.fingerprint !== op.fingerprint)
              fail(409, "This request ID was used for different data.");
            return prior.result;
          }
        }
        const acc = await tx
          .select()
          .from(accounts)
          .where(eq(accounts.owner, owner))
          .orderBy(desc(accounts.createdAt));
        const rowQuery = tx
          .select()
          .from(entries)
          .where(eq(entries.owner, owner))
          .orderBy(
            desc(entries.date),
            desc(entries.createdAt),
            desc(entries.id),
          );
        const rows = await (month ? rowQuery.limit(6) : rowQuery);
        const limits = await tx
          .select()
          .from(budgets)
          .where(
            and(
              eq(budgets.owner, owner),
              month ? eq(budgets.month, month) : undefined,
            ),
          );
        const [extra] = month
          ? []
          : await tx.select().from(books).where(eq(books.owner, owner));
        const ledger = month
          ? []
          : await tx
              .select()
              .from(journals)
              .where(eq(journals.owner, owner))
              .orderBy(asc(journals.at), asc(journals.id));
        const d: Books = {
          books: extra?.data,
          journal: ledger.map(({ owner, amountPaise, at, reverses, ...j }) => ({
            ...j,
            amountPaise: String(amountPaise),
            at: iso(at),
            reverses: reverses ?? undefined,
          })),
          revision: state.revision,
          accounts: acc.map(
            ({
              owner,
              last4,
              notes,
              lastSyncAt,
              openingPaise,
              balancePaise,
              ...a
            }) => ({
              ...a,
              createdAt: iso(a.createdAt),
              updatedAt: iso(a.updatedAt),
              last4: last4 ?? undefined,
              notes: notes ?? undefined,
              lastSyncAt: lastSyncAt ? iso(lastSyncAt) : undefined,
              openingPaise: String(openingPaise),
              balancePaise: String(balancePaise),
            }),
          ),
          transactions: rows.map(
            ({ owner, toAccountId, amountPaise, ...t }) => ({
              ...t,
              createdAt: iso(t.createdAt),
              toAccountId: toAccountId ?? undefined,
              amountPaise: String(amountPaise),
            }),
          ),
          budgets: limits.map(({ owner, limitPaise, ...b }) => ({
            ...b,
            limitPaise: String(limitPaise),
          })),
        };
        if (month) {
          const end = new Date(month + "-01T00:00:00Z");
          end.setUTCMonth(end.getUTCMonth() + 1);
          const values = await tx
            .select({
              kind: entries.kind,
              category: entries.category,
              n: sql<string>`sum(${entries.amountPaise})::text`,
            })
            .from(entries)
            .where(
              and(
                eq(entries.owner, owner),
                eq(entries.status, "posted"),
                gte(entries.date, month + "-01"),
                lt(entries.date, end.toISOString().slice(0, 10)),
              ),
            )
            .groupBy(entries.kind, entries.category);
          const grouped = await tx
            .select({
              a: entries.accountId,
              b: entries.toAccountId,
              n: sql<number>`count(*)::int`,
            })
            .from(entries)
            .where(eq(entries.owner, owner))
            .groupBy(entries.accountId, entries.toAccountId);
          const counts: Record<string, number> = {};
          for (const r of grouped)
            for (const id of [r.a, r.b])
              if (id) counts[id] = (counts[id] ?? 0) + r.n;
          Object.assign(d, { rollup: { month, values, counts } });
        }
        const result = work(d);
        if (!write) return result;
        const versions = new Map(acc.map((a) => [a.id, a.version]));
        const changed = d.accounts
          .filter((a) => versions.get(a.id) !== a.version)
          .map((a) => ({
            ...a,
            owner,
            openingPaise: BigInt(a.openingPaise),
            balancePaise: BigInt(a.balancePaise),
          }));
        if (changed.length)
          await tx
            .insert(accounts)
            .values(changed)
            .onConflictDoUpdate({
              target: [accounts.owner, accounts.id],
              set: {
                nickname: sql`excluded.nickname`,
                notes: sql`excluded.notes`,
                balancePaise: sql`excluded.balance_paise`,
                version: sql`excluded.version`,
                updatedAt: sql`excluded.updated_at`,
                archived: sql`excluded.archived`,
              },
            });
        for (const a of d.accounts) versions.delete(a.id);
        if (versions.size)
          await tx
            .delete(accounts)
            .where(
              and(
                eq(accounts.owner, owner),
                inArray(accounts.id, [...versions.keys()]),
              ),
            );
        const previous = new Map(rows.map((t) => [t.id, t]));
        const updates = d.transactions
          .filter(
            (t) =>
              previous.get(t.id)?.status !== t.status ||
              previous.get(t.id)?.category !== t.category,
          )
          .map((t) => ({ ...t, owner, amountPaise: BigInt(t.amountPaise) }));
        if (updates.length)
          await tx
            .insert(entries)
            .values(updates)
            .onConflictDoUpdate({
              target: [entries.owner, entries.id],
              set: {
                status: sql`excluded.status`,
                category: sql`excluded.category`,
              },
            });
        const oldBudgets = new Map(
          limits.map((b) => [b.month + ":" + b.category, b.limitPaise]),
        );
        const newBudgets = d.budgets
          .filter(
            (b) =>
              oldBudgets.get(b.month + ":" + b.category) !==
              BigInt(b.limitPaise),
          )
          .map((b) => ({ ...b, owner, limitPaise: BigInt(b.limitPaise) }));
        if (newBudgets.length)
          await tx
            .insert(budgets)
            .values(newBudgets)
            .onConflictDoUpdate({
              target: [budgets.owner, budgets.month, budgets.category],
              set: { limitPaise: sql`excluded.limit_paise` },
            });
        if (d.books)
          await tx
            .insert(books)
            .values({ owner, data: d.books })
            .onConflictDoUpdate({
              target: books.owner,
              set: { data: d.books },
            });
        const append = (d.journal ?? []).slice(ledger.length);
        for (let i = 0; i < append.length; i += 500)
          await tx.insert(journals).values(
            append.slice(i, i + 500).map((j) => ({
              ...j,
              owner,
              amountPaise: BigInt(j.amountPaise),
            })),
          );
        if (op) await tx.insert(receipts).values({ owner, ...op, result });
        await tx.insert(outbox).values({
          owner,
          id: crypto.randomUUID(),
          revision: state.revision + 1,
        });
        await tx
          .update(workspaces)
          .set({ revision: state.revision + 1 })
          .where(eq(workspaces.owner, owner));
        return result;
      });
    },
  };
}
