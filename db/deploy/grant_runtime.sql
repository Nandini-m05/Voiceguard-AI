-- Run after migrations as the schema owner. Create the LOGIN role and set its
-- password through your database administrator workflow before applying grants.
BEGIN;
GRANT USAGE ON SCHEMA audit_private TO voiceguard_runtime;
GRANT SELECT ON ALL TABLES IN SCHEMA audit_private TO voiceguard_runtime;
GRANT INSERT ON audit_private.calls, audit_private.audit_jobs, audit_private.audit_results,
  audit_private.findings, audit_private.review_decisions, audit_private.policies TO voiceguard_runtime;
GRANT UPDATE ON audit_private.audit_jobs, audit_private.active_policy TO voiceguard_runtime;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA audit_private TO voiceguard_runtime;
COMMIT;
