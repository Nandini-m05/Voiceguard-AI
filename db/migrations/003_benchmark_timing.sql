ALTER TABLE audit_private.audit_jobs
  ADD COLUMN claimed_at timestamptz,
  ADD COLUMN finished_at timestamptz;

ALTER TABLE audit_private.audit_results
  ADD COLUMN engine_ms double precision
    CHECK (engine_ms >= 0 AND engine_ms < 'Infinity'::double precision);
