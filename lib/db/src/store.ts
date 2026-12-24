import { and, eq, desc } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { workspaces, accounts, entries, budgets } from "./schema/finance";
import type { Store } from "../../../artifacts/api-server/src/routes/finance";
import type { Dashboard } from "../../api-client-react/src/generated";

const iso = (s: string) => new Date(s).toISOString();
// Serialize a user's writes on a single row, including transfers and pending→posted transitions.
export function postgresStore<T extends PgQueryResultHKT>(
  db: PgDatabase<T>,
): Store {
  return {
    async run(owner, write, work) {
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
        const acc = await tx
          .select()
          .from(accounts)
          .where(eq(accounts.owner, owner))
          .orderBy(desc(accounts.createdAt));
        const rows = await tx
          .select()
          .from(entries)
          .where(eq(entries.owner, owner))
          .orderBy(desc(entries.date), desc(entries.createdAt));
        const limits = await tx
          .select()
          .from(budgets)
          .where(eq(budgets.owner, owner));
        const d: Dashboard = {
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
        const result = work(d);
        if (!write) return result;
        const versions = new Map(acc.map((a) => [a.id, a.version]));
        for (const a of d.accounts) {
          if (versions.get(a.id) !== a.version) {
            const value = {
              ...a,
              owner,
              openingPaise: BigInt(a.openingPaise),
              balancePaise: BigInt(a.balancePaise),
            };
            if (!versions.has(a.id)) await tx.insert(accounts).values(value);
            else
              await tx
                .update(accounts)
                .set(value)
                .where(and(eq(accounts.owner, owner), eq(accounts.id, a.id)));
          }
          versions.delete(a.id);
        }
        for (const id of versions.keys())
          await tx
            .delete(accounts)
            .where(and(eq(accounts.owner, owner), eq(accounts.id, id)));
        const previous = new Map(rows.map((r) => [r.id, r.status]));
        for (const t of d.transactions) {
          if (!previous.has(t.id))
            await tx
              .insert(entries)
              .values({ ...t, owner, amountPaise: BigInt(t.amountPaise) });
          else if (previous.get(t.id) !== t.status)
            await tx
              .update(entries)
              .set({ status: t.status })
              .where(and(eq(entries.owner, owner), eq(entries.id, t.id)));
        }
        for (const b of d.budgets) {
          const limitPaise = BigInt(b.limitPaise);
          if (
            !limits.some(
              (k) =>
                k.month === b.month &&
                k.category === b.category &&
                k.limitPaise === limitPaise,
            )
          )
            await tx
              .insert(budgets)
              .values({ ...b, owner, limitPaise })
              .onConflictDoUpdate({
                target: [budgets.owner, budgets.month, budgets.category],
                set: { limitPaise },
              });
        }
        await tx
          .update(workspaces)
          .set({ revision: state.revision + 1 })
          .where(eq(workspaces.owner, owner));
        return result;
      });
    },
  };
}
