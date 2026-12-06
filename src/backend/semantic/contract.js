export const categories = Object.freeze(['credential_request', 'coercion'])
export const labels = Object.freeze(['DETECTED', 'CLEAR', 'UNCERTAIN', 'NOT_APPLICABLE'])
export const reasons = Object.freeze([
  'CUSTOMER_TURN', 'LANGUAGE_UNSUPPORTED', 'TRANSCRIPT_INTEGRITY',
  'LIVE_CREDENTIAL_REQUEST', 'LIVE_COERCION', 'QUOTED_OR_REPORTED',
  'NEGATED_OR_ADVISORY', 'CREDENTIAL_CONTEXT_UNCLEAR', 'COERCION_CONTEXT_UNCLEAR',
  'NO_SUPPORTED_SIGNAL', 'MODEL_ENTAILMENT', 'MODEL_LOW_SCORE', 'MODEL_ABSTAINED',
  'ANALYSIS_UNAVAILABLE', 'TURN_LIMIT',
])

export function validateTurn(turn) {
  if (!turn || !['agent', 'customer'].includes(turn.speaker) ||
      typeof turn.text !== 'string' || turn.text.length > 4096 ||
      typeof turn.language !== 'string' || !/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(turn.language) ||
      turn.language.length > 35 || !Number.isInteger(turn.seq) || turn.seq < 1) {
    throw new TypeError('Invalid semantic turn')
  }
  return { seq: turn.seq, speaker: turn.speaker, language: turn.language.toLowerCase(), text: turn.text }
}

export function classification(turn, model, category, label, reason, confidence = null) {
  return {
    category, label, confidence, speaker: turn.speaker, reason,
    evidence: { eventSeq: turn.seq, text: '[REDACTED]' },
    model: { id: model.id, version: model.version, scoreType: model.scoreType },
    uncertainty: label === 'UNCERTAIN' ? 'UNCERTAIN' : label === 'NOT_APPLICABLE' ? 'NOT_APPLICABLE' : 'NONE',
  }
}

export function isEnglish(language) {
  return language === 'en' || language.startsWith('en-')
}

export function hasUncertainText(text) {
  return !text.trim() || /[\p{Cf}\p{Cc}\p{Cs}]/u.test(text.replace(/[\t\n\r]/g, ''))
}
