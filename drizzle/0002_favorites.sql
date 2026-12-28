CREATE TABLE "favorite" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL,
	"slot" integer NOT NULL,
	"name" text NOT NULL,
	"address" text NOT NULL,
	"approximate" boolean NOT NULL,
	"lng_e6" integer NOT NULL,
	"lat_e6" integer NOT NULL,
	CONSTRAINT "favorite_slot" UNIQUE("user_id","slot"),
	CONSTRAINT "favorite_point" UNIQUE("user_id","lng_e6","lat_e6"),
	CONSTRAINT "favorite_capacity" CHECK ("favorite"."slot" BETWEEN 1 AND 50),
	CONSTRAINT "favorite_bounds" CHECK ("favorite"."lng_e6" BETWEEN -180000000 AND 180000000 AND "favorite"."lat_e6" BETWEEN -85051129 AND 85051129),
	CONSTRAINT "favorite_label" CHECK (length(btrim("favorite"."name")) BETWEEN 1 AND 100 AND length("favorite"."address") <= 600)
);
--> statement-breakpoint
CREATE TABLE "favorite_budget" (
	"user_id" text PRIMARY KEY NOT NULL,
	"full_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "favorite" ADD CONSTRAINT "favorite_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorite_budget" ADD CONSTRAINT "favorite_budget_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;