CREATE TABLE "finance_settings" (
	"owner" text PRIMARY KEY NOT NULL,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_journals" (
	"owner" text NOT NULL,
	"id" uuid NOT NULL,
	"origin" text NOT NULL,
	"action" text NOT NULL,
	"debit" text NOT NULL,
	"credit" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"currency" text NOT NULL,
	"reason" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"reverses" uuid,
	CONSTRAINT "finance_journals_owner_id_pk" PRIMARY KEY("owner","id"),
	CONSTRAINT "balanced_pair" CHECK ("finance_journals"."debit" <> "finance_journals"."credit" AND "finance_journals"."amount_paise">0 AND "finance_journals"."currency"='INR' AND length(trim("finance_journals"."reason")) > 0 AND ("finance_journals"."action"='reversal')=("finance_journals"."reverses" is not null))
);
--> statement-breakpoint
CREATE TABLE "finance_notifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner" text NOT NULL,
	"revision" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner" text NOT NULL,
	"revision" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "finance_receipts" (
	"owner" text NOT NULL,
	"key" text NOT NULL,
	"fingerprint" text NOT NULL,
	"result" jsonb NOT NULL,
	CONSTRAINT "finance_receipts_owner_key_pk" PRIMARY KEY("owner","key")
);
--> statement-breakpoint
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_owner_finance_workspaces_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."finance_workspaces"("owner") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_journals" ADD CONSTRAINT "finance_journals_owner_finance_workspaces_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."finance_workspaces"("owner") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_notifications" ADD CONSTRAINT "finance_notifications_id_finance_outbox_id_fk" FOREIGN KEY ("id") REFERENCES "public"."finance_outbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_notifications" ADD CONSTRAINT "finance_notifications_owner_finance_workspaces_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."finance_workspaces"("owner") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_outbox" ADD CONSTRAINT "finance_outbox_owner_finance_workspaces_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."finance_workspaces"("owner") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_receipts" ADD CONSTRAINT "finance_receipts_owner_finance_workspaces_owner_fk" FOREIGN KEY ("owner") REFERENCES "public"."finance_workspaces"("owner") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "journal_operation" ON "finance_journals" USING btree ("owner","origin");--> statement-breakpoint
CREATE UNIQUE INDEX "one_reversal" ON "finance_journals" USING btree ("owner","reverses");--> statement-breakpoint
CREATE UNIQUE INDEX "event_version" ON "finance_outbox" USING btree ("owner","revision");--> statement-breakpoint
CREATE INDEX "pending_outbox" ON "finance_outbox" USING btree ("delivered_at","created_at");--> statement-breakpoint
CREATE INDEX "paged_history" ON "finance_transactions" USING btree ("owner","date" DESC NULLS LAST,"created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE FUNCTION finance_guard_journal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Journal is append only'; END IF;
 IF NEW.reverses IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM finance_journals j WHERE j.owner=NEW.owner AND j.id=NEW.reverses AND j.action <> 'reversal'
    AND j.debit=NEW.credit AND j.credit=NEW.debit AND j.amount_paise=NEW.amount_paise AND j.currency=NEW.currency
 ) THEN RAISE EXCEPTION 'Invalid reversal'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER finance_immutable BEFORE INSERT OR UPDATE OR DELETE ON finance_journals
 FOR EACH ROW EXECUTE FUNCTION finance_guard_journal();
