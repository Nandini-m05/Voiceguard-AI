CREATE SCHEMA IF NOT EXISTS audit_private;
REVOKE ALL ON SCHEMA audit_private FROM PUBLIC;

CREATE TABLE audit_private.agents (
  id text PRIMARY KEY,
  integration_id text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_private.calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id text NOT NULL REFERENCES audit_private.agents(id),
  external_call_id text NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  provenance jsonb NOT NULL CHECK (jsonb_typeof(provenance) = 'object'),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, external_call_id)
);

CREATE TABLE audit_private.policies (
  version text PRIMARY KEY,
  max_findings smallint NOT NULL CHECK (max_findings BETWEEN 1 AND 50),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_private.active_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  version text NOT NULL REFERENCES audit_private.policies(version)
);

INSERT INTO audit_private.policies (version, max_findings) VALUES ('voiceguard-baseline-v1', 50);
INSERT INTO audit_private.active_policy (version) VALUES ('voiceguard-baseline-v1');

CREATE TABLE audit_private.audit_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL UNIQUE REFERENCES audit_private.calls(id),
  policy_version text NOT NULL REFERENCES audit_private.policies(version),
  engine_version text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','completed','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  claim_token uuid,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'running') = (lease_until IS NOT NULL AND claim_token IS NOT NULL)),
  CHECK ((lease_until IS NULL) = (claim_token IS NULL))
);
CREATE INDEX audit_jobs_ready ON audit_private.audit_jobs(next_attempt_at, id) WHERE status = 'pending';
CREATE INDEX audit_jobs_leased ON audit_private.audit_jobs(lease_until, id) WHERE status = 'running';

CREATE TABLE audit_private.audit_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ordinal bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  job_id uuid NOT NULL UNIQUE REFERENCES audit_private.audit_jobs(id),
  verdict text NOT NULL CHECK (verdict IN ('PASS','FAIL','REVIEW_REQUIRED')),
  policy_version text NOT NULL REFERENCES audit_private.policies(version),
  engine_version text NOT NULL,
  provenance_hash text NOT NULL CHECK (provenance_hash ~ '^[0-9a-f]{64}$'),
  finding_count integer NOT NULL CHECK (finding_count >= 0),
  findings_truncated boolean NOT NULL,
  audited_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_results_verdict_page ON audit_private.audit_results(verdict, ordinal DESC);
CREATE INDEX audit_results_audited_at ON audit_private.audit_results(audited_at);

CREATE TABLE audit_private.findings (
  result_id uuid NOT NULL REFERENCES audit_private.audit_results(id),
  finding_id text NOT NULL CHECK (finding_id ~ '^[0-9a-f]{64}$'),
  position smallint NOT NULL CHECK (position >= 0),
  policy_id text NOT NULL CHECK (policy_id ~ '^P0[1-8]$'),
  severity text NOT NULL CHECK (severity IN ('critical','high','review')),
  event_sequences integer[] NOT NULL,
  reason_code text NOT NULL,
  explanation text NOT NULL,
  evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'array'),
  PRIMARY KEY (result_id, finding_id),
  UNIQUE (result_id, position)
);
CREATE INDEX findings_severity ON audit_private.findings(severity, result_id);

CREATE TABLE audit_private.review_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  result_id uuid NOT NULL REFERENCES audit_private.audit_results(id),
  reviewer_id text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('PASS','FAIL','REVIEW_REQUIRED')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX review_result_page ON audit_private.review_decisions(result_id, created_at DESC, id);

CREATE VIEW audit_private.daily_metrics AS
SELECT (r.audited_at AT TIME ZONE 'UTC')::date AS day, c.agent_id, r.policy_version,
       count(*) AS total,
       count(*) FILTER (WHERE r.verdict = 'PASS') AS passed,
       count(*) FILTER (WHERE r.verdict = 'FAIL') AS failed,
       count(*) FILTER (WHERE r.verdict = 'REVIEW_REQUIRED') AS review_required
FROM audit_private.audit_results r
JOIN audit_private.audit_jobs j ON j.id = r.job_id
JOIN audit_private.calls c ON c.id = j.call_id
GROUP BY 1, 2, 3;

CREATE TABLE audit_private.benchmark_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  commit_sha text CHECK (commit_sha ~ '^[0-9a-f]{7,40}$'),
  config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object'),
  metrics jsonb NOT NULL CHECK (jsonb_typeof(metrics) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION audit_private.reject_history_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Audit history is immutable' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER immutable_policies BEFORE UPDATE OR DELETE ON audit_private.policies
FOR EACH ROW EXECUTE FUNCTION audit_private.reject_history_change();
CREATE TRIGGER immutable_calls BEFORE UPDATE OR DELETE ON audit_private.calls
FOR EACH ROW EXECUTE FUNCTION audit_private.reject_history_change();
CREATE TRIGGER immutable_results BEFORE UPDATE OR DELETE ON audit_private.audit_results
FOR EACH ROW EXECUTE FUNCTION audit_private.reject_history_change();
CREATE TRIGGER immutable_findings BEFORE UPDATE OR DELETE ON audit_private.findings
FOR EACH ROW EXECUTE FUNCTION audit_private.reject_history_change();
CREATE TRIGGER immutable_reviews BEFORE UPDATE OR DELETE ON audit_private.review_decisions
FOR EACH ROW EXECUTE FUNCTION audit_private.reject_history_change();
