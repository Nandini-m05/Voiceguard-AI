# Optional semantic classification

The deterministic engine remains authoritative for trusted events, identity verification, consent, authorization, and the original audit. The semantic layer is an opt-in composition API. The existing API and worker continue to use the deterministic engine by default. This change does not migrate the database or add a semantic field to stored results.

## Use the contextual adapter

```js
import { auditWithSemantics } from './src/backend/semantic/audit.js'
import { createContextualClassifier } from './src/backend/semantic/contextual.js'

const classifier = createContextualClassifier({
  enableHindiEnglish: true,
  credentialAliases: ['access phrase'],
})

const result = await auditWithSemantics(call, {
  auditOptions: { provenance },
  classifier,
  budget: { maxAgentTurns: 64, timeoutMs: 5000 },
})
```

Use the same trusted integration boundary to build provenance as for a normal audit. With no classifier passed, the result contains only the original audit and its verdict, with semantic set to null. With a classifier enabled, the returned audit field still holds the complete deterministic result. The top-level verdict is a conservative overlay. Original FAIL wins, original REVIEW_REQUIRED stays in review, and a positive semantic prediction, abstention, malformed output, timeout or exhausted turn budget can only route an otherwise passing call to review. The module has no capability to change verification state or persist an audit amendment.

A substitute supplies model metadata and classify(turn, { signal }). A turn contains only sequence number, speaker attribution from the validated transcript-event type, language tag, and transcript text. Speaker is derived from event type, so a transcript claiming a different speaker has no effect. The adapter receives no provenance, identity, or payment state. The classifier returns one item per category with a label, confidence when supported, fixed reason code, model ID and version, uncertainty status, and redacted evidence mapped to the event sequence. The wrapper rebuilds evidence and attribution itself. Customer turns are not classified as agent violations. A successful call with no applicable transcript can use the original structural verdict.

Contextual patterns apply within an utterance. They check for live requests or threats, distinguish reported speech and explicitly quoted language, account for bounded local negation, and recognize approved credential entry on an official destination when the agent is not the recipient. Custom aliases are bounded literal phrases and change the contextual adapter version. The optional Hindi-English extension covers a narrow set of Hindi and Latin-script code-switched phrases. Unsupported languages and damaged text abstain. This layer has no learned confidence. Complex sarcasm, indirect threats, multi-turn grounding and novel dialects remain limited.

## Experimental pretrained adapter

The optional adapter uses local q8 MobileBERT trained for MNLI, with one fixed entailment hypothesis for coercion and one for credential requests. The score is uncalibrated. Scores at or above 0.75 are positive, scores at or below 0.35 are clear, and intermediate scores abstain. English text above 800 code units, unsupported languages, and damaged transcripts abstain. The application does not install or load the optional model package on startup.

The isolated package has its own lockfile. Install its dependencies and download the five files below from the pinned repository revision. Keep the onnx file in the onnx subdirectory. All five are checked against SHA-256 values before loading. Runtime inference disables remote models and does not transmit transcript text. The provider should run only on a trusted host. A deadline limits how long the caller waits. Native inference already in flight might finish afterward.

```sh
npm ci
npm ci --prefix tools/semantic-transformer
mkdir -p /path/to/mobilebert/onnx
base=https://huggingface.co/Xenova/mobilebert-uncased-mnli/resolve/fe99b998d5f23bdf292de21462a3dd01d8020487
for file in config.json tokenizer.json tokenizer_config.json special_tokens_map.json onnx/model_quantized.onnx; do
  curl --fail --location "$base/$file" -o "/path/to/mobilebert/$file"
done

npm run --silent evaluate:semantic -- --split development
npm run --silent evaluate:semantic -- --split held-out --model-dir /path/to/mobilebert
npm test
```

## Independent evaluation protocol

The development set lives under fixtures/semantic and the held-out set lives under fixtures/held-out. Both contain invented utterances and independently authored per-category labels. Predictions, scores and metrics never become labels. The evaluator compares the existing P02/P03 functions directly against the same cases used for the contextual adapter and MobileBERT. It emits per-case IDs and decisions, overall micro counts, metrics by class and language, and no transcript text.

Precision, recall and F1 evaluate definitive positive/negative labels. On a positive case, a clear or abstaining prediction is a false negative. Abstention on a negative is reported separately from a true negative. Ambiguous labels are excluded from the binary denominator and reported separately with counts routed to uncertainty. Classes or language slices with no applicable denominator have null metrics. This deliberately small, synthetic diagnostic set cannot establish production accuracy or calibration. Use an independent representative dataset before relying on any measured rate operationally.

## Measured held-out results

The run scored 45 utterances against two categories. It included 23 definitive positives and seven ambiguous decisions. All three classifiers used the same labels.

| Classifier | Precision | Recall | F1 | False positives | False negatives |
|---|---:|---:|---:|---:|---:|
| Deterministic P02/P03 | 100.0% | 8.7% | 16.0% | 0 | 21 |
| Contextual rules | 100.0% | 82.6% | 90.5% | 0 | 4 |
| MobileBERT q8 MNLI | 60.0% | 13.0% | 21.4% | 2 | 20 |

Contextual recall was 11/13 for credential requests and 8/10 for coercion. It detected all four Hindi and Hindi-Latin positives in this small sample. It missed both French positives, one indirect English threat, and one obfuscated English credential request. The contextual classifier marked five ambiguous cases uncertain and two detected. The integration routes both outputs to review. MobileBERT abstained on the unsupported multilingual cases and produced two coercion false positives. It remains experimental.
