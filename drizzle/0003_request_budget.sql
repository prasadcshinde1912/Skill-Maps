CREATE TABLE "request_budget_attempt" (
	"id" uuid PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"reserved_at" timestamp with time zone NOT NULL,
	"credits" integer NOT NULL,
	"settled" boolean NOT NULL,
	CONSTRAINT "request_budget_credits" CHECK ("request_budget_attempt"."credits" BETWEEN 1 AND 101 AND ("request_budget_attempt"."settled" OR "request_budget_attempt"."credits"=101)),
	CONSTRAINT "request_budget_time" CHECK (isfinite("request_budget_attempt"."reserved_at"))
);
--> statement-breakpoint
CREATE TABLE "request_budget_scope" (
	"scope" text PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "request_budget_scope_name" CHECK ("request_budget_scope"."scope" IN ('navigation','experts')),
	CONSTRAINT "request_budget_scope_version" CHECK ("request_budget_scope"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "request_budget_attempt" ADD CONSTRAINT "request_budget_attempt_scope_request_budget_scope_scope_fk" FOREIGN KEY ("scope") REFERENCES "public"."request_budget_scope"("scope") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "request_budget_scope_time" ON "request_budget_attempt" USING btree ("scope","reserved_at");--> statement-breakpoint
-- No scope is provisioned automatically, including during migration or restart.
-- Grant an isolated runtime role EXECUTE on these functions only, after the
-- operator has reconciled previous quota consumption and explicitly seeded v1.
CREATE FUNCTION public.reserve_request_budget(budget_scope text, routing boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
SET lock_timeout = '750ms' AS $$
DECLARE
  version_number integer;
  stamp timestamptz;
  used bigint;
  recent bigint;
  cost integer;
  ticket uuid;
BEGIN
  IF budget_scope IS NULL OR budget_scope NOT IN ('navigation','experts') OR routing IS NULL
    THEN RAISE EXCEPTION 'Invalid budget request'; END IF;
  SELECT s.version INTO version_number FROM public.request_budget_scope s
    WHERE s.scope=budget_scope FOR UPDATE;
  IF NOT FOUND OR version_number <> 1 THEN RAISE EXCEPTION 'Budget not provisioned'; END IF;
  stamp := clock_timestamp();
  DELETE FROM public.request_budget_attempt a WHERE a.scope=budget_scope
    AND a.reserved_at <= stamp - interval '24 hours';
  SELECT coalesce(sum(a.credits),0), count(*) FILTER (WHERE a.reserved_at > stamp - interval '1 second')
    INTO used,recent FROM public.request_budget_attempt a WHERE a.scope=budget_scope;
  cost := CASE WHEN routing THEN 101 ELSE 1 END;
  IF used + cost > 2400 OR recent >= 4 THEN RETURN NULL; END IF;
  ticket := gen_random_uuid();
  INSERT INTO public.request_budget_attempt (id,scope,reserved_at,credits,settled)
    VALUES(ticket,budget_scope,stamp,cost,NOT routing);
  RETURN ticket;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.settle_request_budget(budget_scope text, ticket uuid, meters double precision)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
SET lock_timeout = '750ms' AS $$
DECLARE
  version_number integer;
  stamp timestamptz;
BEGIN
  IF budget_scope IS NULL OR budget_scope NOT IN ('navigation','experts') OR ticket IS NULL
    OR meters IS NULL OR NOT (meters > 0 AND meters <= 50000000)
    THEN RAISE EXCEPTION 'Invalid settlement'; END IF;
  SELECT s.version INTO version_number FROM public.request_budget_scope s
    WHERE s.scope=budget_scope FOR UPDATE;
  IF NOT FOUND OR version_number <> 1 THEN RAISE EXCEPTION 'Budget not provisioned'; END IF;
  stamp := clock_timestamp();
  UPDATE public.request_budget_attempt a
    SET credits=1+floor(meters/500000)::integer, settled=true
    WHERE a.scope=budget_scope AND a.id=ticket AND NOT a.settled AND a.credits=101
      AND a.reserved_at > stamp - interval '24 hours';
  RETURN FOUND;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.reserve_request_budget(text,boolean) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.settle_request_budget(text,uuid,double precision) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.request_budget_scope, public.request_budget_attempt FROM PUBLIC;
