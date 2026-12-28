CREATE TABLE public."auth_budget" (
	"slot" integer PRIMARY KEY NOT NULL,
	"full_at" timestamp with time zone NOT NULL,
	CONSTRAINT "budget_slot" CHECK ("auth_budget"."slot" BETWEEN 0 AND 393225),
	CONSTRAINT "budget_finite" CHECK (isfinite("auth_budget"."full_at"))
);
--> statement-breakpoint
CREATE INDEX "budget_expiry" ON public."auth_budget" USING btree ("full_at");
--> statement-breakpoint
-- Slots 0..9 are permanent endpoint locks; maintenance only prunes subject slots.
CREATE FUNCTION public.admit_auth(endpoint integer, capacity integer, step_ms integer,
                                  subject integer, quota integer, spacing_ms integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog SET lock_timeout = '750ms' AS $$
DECLARE
  stamp timestamptz;
  debt timestamptz;
  tick interval;
  spacing interval;
  subject_range integer;
BEGIN
  IF endpoint IS NULL OR endpoint NOT BETWEEN 0 AND 9
     OR capacity IS NULL OR capacity NOT BETWEEN 1 AND 100
     OR step_ms IS NULL OR step_ms NOT BETWEEN 100 AND 1200000 THEN
    RAISE EXCEPTION 'Invalid budget';
  END IF;

  -- Email ranges 0..3, verified owner ranges 4..5, otherwise service only.
  IF endpoint BETWEEN 4 AND 7 THEN
    IF subject IS NOT NULL OR quota IS NOT NULL OR spacing_ms IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid budget';
    END IF;
  ELSE
    subject_range := CASE WHEN endpoint < 4 THEN endpoint ELSE endpoint - 4 END;
    IF subject IS NULL OR subject NOT BETWEEN 10 AND 393225
       OR quota IS NULL OR quota NOT BETWEEN 1 AND 100
       OR spacing_ms IS NULL OR spacing_ms NOT BETWEEN 100 AND 1200000 THEN
      RAISE EXCEPTION 'Invalid budget';
    END IF;
    IF (subject - 10) / 65536 <> subject_range THEN
      RAISE EXCEPTION 'Invalid budget';
    END IF;
  END IF;

  tick := step_ms * interval '1 millisecond';
  spacing := spacing_ms * interval '1 millisecond';
  INSERT INTO public.auth_budget VALUES (endpoint, clock_timestamp())
    ON CONFLICT DO NOTHING;
  SELECT full_at INTO STRICT debt FROM public.auth_budget WHERE slot = endpoint FOR UPDATE;
  stamp := clock_timestamp();
  IF debt > stamp + (capacity - 1) * tick THEN RETURN false; END IF;

  IF subject IS NOT NULL THEN
    INSERT INTO public.auth_budget AS b VALUES (subject, stamp + spacing)
      ON CONFLICT (slot) DO UPDATE SET full_at = greatest(b.full_at, stamp) + spacing
      WHERE b.full_at <= stamp + (quota - 1) * spacing;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  UPDATE public.auth_budget SET full_at = greatest(debt, stamp) + tick WHERE slot = endpoint;
  RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.admit_auth(integer,integer,integer,integer,integer,integer) FROM PUBLIC;
