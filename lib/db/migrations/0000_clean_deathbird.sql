CREATE TABLE "finance_accounts" (
	"owner" text NOT NULL,
	"id" uuid NOT NULL,
	"bank_id" text NOT NULL,
	"nickname" text NOT NULL,
	"account_type" text NOT NULL,
	"currency" text NOT NULL,
	"last4" text,
	"notes" text,
	"opening_paise" bigint NOT NULL,
	"balance_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"last_sync_at" timestamp with time zone,
	"archived" boolean NOT NULL,
	CONSTRAINT "finance_accounts_owner_id_pk" PRIMARY KEY("owner","id"),
	CONSTRAINT "last_four_only" CHECK ("finance_accounts"."last4" ~ '^[0-9]{4}$'),
	CONSTRAINT "inr_only" CHECK ("finance_accounts"."currency"='INR'),
	CONSTRAINT "manual_only" CHECK ("finance_accounts"."status"='manual')
);
--> statement-breakpoint
CREATE TABLE "finance_budgets" (
	"owner" text NOT NULL,
	"month" text NOT NULL,
	"category" text NOT NULL,
	"limit_paise" bigint NOT NULL,
	CONSTRAINT "finance_budgets_owner_month_category_pk" PRIMARY KEY("owner","month","category"),
	CONSTRAINT "positive_budget" CHECK ("finance_budgets"."limit_paise">0)
);
--> statement-breakpoint
CREATE TABLE "finance_transactions" (
	"owner" text NOT NULL,
	"id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"to_account_id" uuid,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"category" text NOT NULL,
	"description" text NOT NULL,
	"date" date NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "finance_transactions_owner_id_pk" PRIMARY KEY("owner","id"),
	CONSTRAINT "positive_amount" CHECK ("finance_transactions"."amount_paise" > 0),
	CONSTRAINT "different_accounts" CHECK (("finance_transactions"."kind"='transfer')=("finance_transactions"."to_account_id" is not null) AND "finance_transactions"."account_id" is distinct from "finance_transactions"."to_account_id")
);
--> statement-breakpoint
CREATE TABLE "finance_workspaces" (
	"owner" text PRIMARY KEY NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "finance_accounts" ADD CONSTRAINT "finance_accounts_owner_finance_workspaces_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."finance_workspaces"("owner") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_budgets" ADD CONSTRAINT "finance_budgets_owner_finance_workspaces_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."finance_workspaces"("owner") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_owner_finance_workspaces_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."finance_workspaces"("owner") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_owner_account_id_finance_accounts_owner_id_fk" FOREIGN KEY ("owner","account_id") REFERENCES "public"."finance_accounts"("owner","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_transactions" ADD CONSTRAINT "finance_transactions_owner_to_account_id_finance_accounts_owner_id_fk" FOREIGN KEY ("owner","to_account_id") REFERENCES "public"."finance_accounts"("owner","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_by_bank" ON "finance_accounts" USING btree ("owner","bank_id");--> statement-breakpoint
CREATE INDEX "source_history" ON "finance_transactions" USING btree ("owner","account_id","date");--> statement-breakpoint
CREATE INDEX "destination_history" ON "finance_transactions" USING btree ("owner","to_account_id","date");