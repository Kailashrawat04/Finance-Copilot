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
    index("paged_history").on(
      t.owner,
      t.date.desc(),
      t.createdAt.desc(),
      t.id.desc(),
    ),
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
import { jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import type { Settings, Journal } from "../../../finance/src/books";
// A row represents the complete balanced pair, including both legs of a transfer.
export const journals = pgTable(
  "finance_journals",
  {
    owner: user(),
    id: uuid("id").notNull(),
    origin: text("origin").notNull(),
    action: text("action").$type<Journal["action"]>().notNull(),
    debit: text("debit").notNull(),
    credit: text("credit").notNull(),
    amountPaise: money("amount_paise"),
    currency: text("currency").$type<"INR">().notNull(),
    reason: text("reason").notNull(),
    at: time("at").notNull(),
    reverses: uuid("reverses"),
  },
  (t) => [
    primaryKey({ columns: [t.owner, t.id] }),
    uniqueIndex("journal_operation").on(t.owner, t.origin),
    uniqueIndex("one_reversal").on(t.owner, t.reverses),
    check(
      "balanced_pair",
      sql`${t.debit} <> ${t.credit} AND ${t.amountPaise}>0 AND ${t.currency}='INR' AND length(trim(${t.reason})) > 0 AND (${t.action}='reversal')=(${t.reverses} is not null)`,
    ),
  ],
);
export const books = pgTable("finance_settings", {
  owner: user().primaryKey(),
  data: jsonb("data").$type<Settings>().notNull(),
});
export const receipts = pgTable(
  "finance_receipts",
  {
    owner: user(),
    key: text("key").notNull(),
    fingerprint: text("fingerprint").notNull(),
    result: jsonb("result").notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.key] })],
);
export const outbox = pgTable(
  "finance_outbox",
  {
    id: uuid("id").primaryKey(),
    owner: user(),
    revision: integer("revision").notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
    deliveredAt: time("delivered_at"),
  },
  (t) => [
    uniqueIndex("event_version").on(t.owner, t.revision),
    index("pending_outbox").on(t.deliveredAt, t.createdAt),
  ],
);
export const notifications = pgTable("finance_notifications", {
  id: uuid("id")
    .primaryKey()
    .references(() => outbox.id),
  owner: user(),
  revision: integer("revision").notNull(),
  createdAt: time("created_at").defaultNow().notNull(),
});

export const localUsers = pgTable(
  "finance_logins",
  {
    id: uuid("id").primaryKey(),
    username: text("username").notNull().unique(),
    credential: text("credential").notNull(),
    role: text("role").notNull(),
    workspace: text("workspace").notNull(),
    disabled: boolean("disabled").default(false).notNull(),
  },
  (t) => [check("valid_role", sql`${t.role} in ('owner','viewer')`)],
);
export const localSessions = pgTable(
  "finance_sessions",
  {
    digest: text("digest").primaryKey(),
    userId: uuid("user_id")
      .references(() => localUsers.id, { onDelete: "cascade" })
      .notNull(),
    expires: time("expires").notNull(),
  },
  (t) => [
    index("session_expiry").on(t.expires),
    index("session_identity").on(t.userId),
  ],
);
