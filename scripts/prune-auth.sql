-- One owner-operated batch. Slots 0..9 are permanent endpoint locks.
WITH expired AS (
  SELECT slot FROM public.auth_budget
  WHERE slot >= 10 AND full_at <= statement_timestamp()
  ORDER BY full_at LIMIT 256 FOR UPDATE SKIP LOCKED
)
DELETE FROM public.auth_budget AS b USING expired
WHERE b.slot = expired.slot AND b.full_at <= statement_timestamp();
