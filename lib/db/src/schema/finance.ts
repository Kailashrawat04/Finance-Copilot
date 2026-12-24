import {
  pgTable,
  text,
  uuid,
  boolean,
  integer,
  timestamp,
  primaryKey,
  foreignKey,
  index,
  bigint,
  check,
  date,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type {
  Account,
  Transaction,
  Budget,
} from "../../../api-client-react/src/generated";
const user = () =>
  text("owner")
    .notNull()
    .references(() => workspaces.owner, { onDelete: "restrict" });
const money = (name: string) => bigint(name, { mode: "bigint" }).notNull();
const time = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "string" });
export const workspaces = pgTable("finance_workspaces", {
  owner: text("owner").primaryKey(),
  revision: integer("revision").notNull().default(0),
});
export const accounts = pgTable(
  "finance_accounts",
  {
    owner: user(),
    id: uuid("id").notNull(),
    bankId: text("bank_id").$type<Account["bankId"]>().notNull(),
    nickname: text("nickname").notNull(),
    type: text("account_type").$type<Account["type"]>().notNull(),
    currency: text("currency").$type<"INR">().notNull(),
    last4: text("last4"),
    notes: text("notes"),
    openingPaise: money("opening_paise"),
    balancePaise: money("balance_paise"),
    status: text("status").$type<Account["status"]>().notNull(),
    version: integer("version").notNull(),
    createdAt: time("created_at").notNull(),
    updatedAt: time("updated_at").notNull(),
    lastSyncAt: time("last_sync_at"),
    archived: boolean("archived").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.owner, t.id] }),
    index("account_by_bank").on(t.owner, t.bankId),
    check("last_four_only", sql`${t.last4} ~ '^[0-9]{4}$'`),
    check("inr_only", sql`${t.currency}='INR'`),
    check("manual_only", sql`${t.status}='manual'`),
  ],
);
export const entries = pgTable(
  "finance_transactions",
  {
    owner: user(),
    id: uuid("id").notNull(),
    accountId: uuid("account_id").notNull(),
    toAccountId: uuid("to_account_id"),
    kind: text("kind").$type<Transaction["kind"]>().notNull(),
    status: text("status").$type<Transaction["status"]>().notNull(),
    amountPaise: money("amount_paise"),
    category: text("category").$type<Transaction["category"]>().notNull(),
    description: text("description").notNull(),
    date: date("date").notNull(),
    createdAt: time("created_at").notNull(),
    source: text("source").$type<Transaction["source"]>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.owner, t.id] }),
    foreignKey({
      columns: [t.owner, t.accountId],
      foreignColumns: [accounts.owner, accounts.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.owner, t.toAccountId],
      foreignColumns: [accounts.owner, accounts.id],
    }).onDelete("restrict"),
    index("source_history").on(t.owner, t.accountId, t.date),
    index("destination_history").on(t.owner, t.toAccountId, t.date),
    check("positive_amount", sql`${t.amountPaise} > 0`),
    check(
      "different_accounts",
      sql`(${t.kind}='transfer')=(${t.toAccountId} is not null) AND ${t.accountId} is distinct from ${t.toAccountId}`,
    ),
  ],
);
export const budgets = pgTable(
  "finance_budgets",
  {
    owner: user(),
    month: text("month").notNull(),
    category: text("category").$type<Budget["category"]>().notNull(),
    limitPaise: money("limit_paise"),
  },
  (t) => [
    primaryKey({ columns: [t.owner, t.month, t.category] }),
    check("positive_budget", sql`${t.limitPaise}>0`),
  ],
);
