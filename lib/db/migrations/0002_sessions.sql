CREATE TABLE "finance_sessions" (
	"digest" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_logins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"credential" text NOT NULL,
	"role" text NOT NULL,
	"workspace" text NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	CONSTRAINT "finance_logins_username_unique" UNIQUE("username"),
	CONSTRAINT "valid_role" CHECK ("finance_logins"."role" in ('owner','viewer'))
);
--> statement-breakpoint
ALTER TABLE "finance_sessions" ADD CONSTRAINT "finance_sessions_user_id_finance_logins_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."finance_logins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_expiry" ON "finance_sessions" USING btree ("expires");--> statement-breakpoint
CREATE INDEX "session_identity" ON "finance_sessions" USING btree ("user_id");