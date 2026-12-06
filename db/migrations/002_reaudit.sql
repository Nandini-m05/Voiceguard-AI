-- One initial delivery per call, plus one audit job per pinned policy and engine.
ALTER TABLE audit_private.audit_jobs
  ADD COLUMN is_initial boolean NOT NULL DEFAULT true,
  DROP CONSTRAINT audit_jobs_call_id_key,
  ADD CONSTRAINT audit_jobs_audit_identity UNIQUE (call_id, policy_version, engine_version),
  ADD CONSTRAINT audit_jobs_result_identity UNIQUE (id, policy_version, engine_version);

CREATE UNIQUE INDEX audit_jobs_initial_call ON audit_private.audit_jobs(call_id) WHERE is_initial;

ALTER TABLE audit_private.audit_results
  ADD CONSTRAINT audit_results_pinned_job
    FOREIGN KEY (job_id, policy_version, engine_version)
    REFERENCES audit_private.audit_jobs(id, policy_version, engine_version);

DROP INDEX audit_private.audit_jobs_ready;
CREATE INDEX audit_jobs_ready ON audit_private.audit_jobs(engine_version, next_attempt_at, id)
  WHERE status = 'pending';
