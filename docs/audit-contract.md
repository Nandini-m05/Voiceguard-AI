# Audit contract v1

`auditCall(input, options)` accepts a parsed JSON object. It either returns a deterministic audit or throws an `AuditInputError` with a stable code and no submitted value in its message. Invalid submissions have no audit verdict.

## Call and event shape

A call has callId, agentId, startedAt, endedAt, language, and events. The end time is null for an open or interrupted call. IDs are bounded opaque ASCII tokens. Use UTC timestamps with whole seconds or exactly three fractional digits. Timestamps are normalized to milliseconds. Event timestamps, when provided, must be nondecreasing and within the call interval. An event has a positive integer seq, type, and optional at. Transcript events contain text. Structured events can include a source object containing an integrationId claim.

| Types | Required additional fields |
|---|---|
| CALL_STARTED, CALL_ENDED | None |
| AGENT_MESSAGE, CUSTOMER_MESSAGE | text |
| IDENTITY_VERIFIED, VERIFICATION_REVOKED, SENSITIVE_DISCLOSURE, CONSENT_GRANTED, CONSENT_WITHDRAWN, RECORDING_STARTED, RECORDING_CAPTURED, RECORDING_STOPPED, OPT_OUT, COLLECTION_ATTEMPT | metadata.scope |
| COMMITMENT_APPROVED | metadata.actionId and optional metadata.expiresAt |
| FINANCIAL_COMMITMENT | metadata.actionId |

Strict schemas reject unknown fields or event types. The engine accepts at most 256 events, 4,096 UTF-16 code units per transcript event, and 256 KiB of canonical UTF-8 JSON. A future HTTP adapter must enforce a raw body limit before parsing. Sequence order must be strictly increasing. Gaps, a missing first sequence, incomplete boundaries, post-termination events, and unattested coverage require review. A closed call needs authenticated start and end markers and an end timestamp. When opening or closing markers carry timestamps, those timestamps must agree with their respective envelope timestamps for the boundaries to establish completeness.

## Provenance and policy

The ingest adapter must authenticate the integration, bind it to the call and agent, and check authority per event type before issuing a provenance manifest. Internal options.provenance contains inputHash, completeCoverage, and events, an array of attested seq and integrationId pairs. Never copy these options from caller-controlled JSON. The manifest is bound to the SHA-256 of the validated call returned by canonicalizeCall. Integration identifiers in the payload are claims. An integration must be authorized to attest complete event coverage before the adapter sets completeCoverage. The sample adapter uses synthetic data only.

P01 verifies the same scope previously in this call. Revocation invalidates verification. P04 requires prior same-scope consent at recording start and on each observed capture. A recording scope can have one active session at a time. A repeated start, or capture or stop without an observed active session, requires review. Active recording at withdrawal is uncertain evidence by itself. A subsequent observed capture with withdrawn consent confirms a violation. P05 requires prior approval for the exact action ID. An action ID has one authorization per call and the authorization is single-use. Repeated approval requires review and cannot restore, renew, or replace that authorization. New authorizations use distinct action IDs. An expiration is exclusive and evaluated against the commitment timestamp. P06 checks same-scope opt-out within this call. P07 reports incomplete, contradictory or untrusted structural evidence. P08 treats policy instructions in transcripts as review evidence and isolates all transcript content from protected state.

An absent prerequisite confirms a violation only with an intact prefix, trusted call boundaries and attested coverage. A gap or untrusted structural event makes older state uncertain for subsequent events. An explicit, still-current denial can establish a violation on partial evidence. English P02 and P03 patterns cover limited high-confidence requests and threats. Unsupported or ambiguous applicable speech requires review. These checks do not claim general semantic coverage.

In engine 1.0.2, bounded English customer objections can independently trigger P04 or P06 review. A transcript alone cannot authorize a consent or opt-out state change or establish the scope of a request. Confirmed structured violations still take precedence.

Blank transcript text, unpaired surrogates, and Unicode control or format characters require review. Tabs and ordinary line breaks are allowed in nonblank text. The policy override heuristic normalizes compatibility characters, format characters and whitespace for detection. These transformations never affect structural facts or canonical input hashing. Format characters can also be legitimate, so this check records uncertainty without classifying them as violations.

## Determinism and evidence

The schema reconstructs objects in fixed key order and preserves event array order. Timestamps and language casing are normalized. The result includes inputHash, provenanceHash, policyVersion and engineVersion. Identical canonical input, normalized provenance and versions produce identical results. Finding IDs are derived from those inputs, the rule, reason code, and event references.

Confirmed violations determine FAIL even when findings are truncated. Otherwise, any unresolved finding means REVIEW_REQUIRED. PASS requires sufficient evidence. The evidence renderer only releases sequence numbers and enum event types. Transcript, sources and metadata are fully withheld, including from explanations and validation errors.
