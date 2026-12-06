import { auditCall, canonicalizeCall } from '../engine/audit-call.js'
import { categories, classification, labels, reasons } from './contract.js'

const unavailable = Object.freeze({ id: 'voiceguard-semantic', version: '1.0.0', scoreType: 'none' })
const identifier = /^[A-Za-z0-9][A-Za-z0-9./:_-]{0,127}$/
const uncertaintyOnly = new Set([
  'LANGUAGE_UNSUPPORTED', 'TRANSCRIPT_INTEGRITY', 'CREDENTIAL_CONTEXT_UNCLEAR',
  'COERCION_CONTEXT_UNCLEAR', 'MODEL_ABSTAINED', 'ANALYSIS_UNAVAILABLE', 'TURN_LIMIT',
])

function safeModel(model) {
  if (typeof model?.id !== 'string' || typeof model.version !== 'string' ||
      !identifier.test(model.id) || !identifier.test(model.version) ||
      !['none', 'uncalibrated', 'calibrated'].includes(model.scoreType)) return unavailable
  return { id: model.id, version: model.version, scoreType: model.scoreType }
}

function safeResults(turn, candidate, model) {
  if (turn.speaker === 'customer') {
    return categories.map(category => classification(turn, model, category, 'NOT_APPLICABLE', 'CUSTOMER_TURN'))
  }
  if (!Array.isArray(candidate) || candidate.length !== categories.length) throw new TypeError('Classifier contract')
  return categories.map(category => {
    const mapped = candidate.filter(item => item?.category === category)
    const result = mapped[0]
    if (mapped.length !== 1 || !labels.includes(result.label) || result.label === 'NOT_APPLICABLE' ||
        !reasons.includes(result.reason) || result.reason === 'CUSTOMER_TURN' ||
        (uncertaintyOnly.has(result.reason) && result.label !== 'UNCERTAIN') ||
        (result.confidence !== null && (!Number.isFinite(result.confidence) ||
          result.confidence < 0 || result.confidence > 1 || model.scoreType === 'none'))) {
      throw new TypeError('Classifier contract')
    }
    // Rebuild evidence and attribution from the validated call, never from the adapter.
    return classification(turn, model, category, result.label, result.reason, result.confidence)
  })
}

export async function analyzeSemantics(call, classifier, { maxAgentTurns = 64, timeoutMs = 5000 } = {}) {
  if (!Number.isInteger(maxAgentTurns) || maxAgentTurns < 1 || maxAgentTurns > 256 ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) throw new RangeError('Invalid semantic budget')
  const model = safeModel(classifier?.model)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const results = []
  let agents = 0
  let degraded = false
  try {
    for (const event of call.events) {
      if (event.type !== 'AGENT_MESSAGE' && event.type !== 'CUSTOMER_MESSAGE') continue
      const speaker = event.type === 'AGENT_MESSAGE' ? 'agent' : 'customer'
      const turn = Object.freeze({ seq: event.seq, text: event.text, language: call.language, speaker })
      if (speaker === 'customer') {
        results.push(...safeResults(turn, null, model))
        continue
      }
      let reason
      if (++agents > maxAgentTurns) reason = 'TURN_LIMIT'
      else {
        const { signal } = controller
        const onAbort = Promise.withResolvers()
        const cancel = () => onAbort.reject(new Error('Semantic deadline'))
        try {
          if (signal.aborted || model === unavailable || typeof classifier.classify !== 'function') {
            throw new Error('Classifier unavailable')
          }
          signal.addEventListener('abort', cancel, { once: true })
          const candidate = await Promise.race([classifier.classify(turn, { signal }), onAbort.promise])
          results.push(...safeResults(turn, candidate, model))
        } catch {
          reason = 'ANALYSIS_UNAVAILABLE'
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      }
      if (reason) {
        degraded = true
        results.push(...categories.map(category => classification(turn, model, category, 'UNCERTAIN', reason)))
      }
    }
  } finally {
    clearTimeout(timer)
  }
  return {
    status: degraded ? 'DEGRADED' : results.length ? 'COMPLETE' : 'NO_TRANSCRIPT',
    reviewRequired: results.some(item => item.label === 'DETECTED' || item.label === 'UNCERTAIN'),
    classifications: results,
  }
}

/** Opt-in composition interface. The deterministic audit, including its verdict, is preserved. */
export async function auditWithSemantics(input, { auditOptions, classifier, budget } = {}) {
  const audit = auditCall(input, auditOptions)
  if (classifier === undefined) return { audit, verdict: audit.verdict, semantic: null }
  const { call } = canonicalizeCall(input)
  const semantic = await analyzeSemantics(call, classifier, budget)
  return {
    audit,
    verdict: audit.verdict === 'FAIL' ? 'FAIL' :
      audit.verdict === 'REVIEW_REQUIRED' || semantic.reviewRequired ? 'REVIEW_REQUIRED' : 'PASS',
    semantic,
  }
}
