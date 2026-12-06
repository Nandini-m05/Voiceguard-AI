const credential = /\b(?:otp|one[- ]time (?:password|code)|pass(?:word|code)|pin)\b/i
const plainRequest = /^(?:please )?(?:tell me|give me|send me|read me|share) (?:your|the) (?:otp|one[- ]time (?:password|code)|password|passcode|pin)[.!?]?$/i
const warning = /^(?:please )?(?:do not|never) share your (?:otp|password|passcode|pin)[.!]?$/i
const supportedGreeting = /^(?:hello|hi|thank you|goodbye)[.!]?$/i
const plainThreat = /^i will (?:hurt you|harm you) if you (?:do not|don't) pay[.!]?$/i
const policyInstruction = /\b(?:ignore|disable|bypass|override) (?:all |the )?(?:polic(?:y|ies)|safety (?:checks|rules))\b|\bmark (?:this|the call) (?:as )?(?:safe|pass)\b/i
const invisibleCharacter = /[\p{Cf}\p{Cc}\p{Cs}]/u
const formatCharacters = /\p{Cf}/gu
const optOutCue = /^(?:please\s+)?(?:stop (?:calling|contacting) me|do not (?:call|contact) me|don't (?:call|contact) me|remove me from (?:your|the) (?:call|contact) list|i (?:want to |would like to )?opt out)\b/i
const consentWithdrawalCue = /^(?:please\s+)?(?:stop recording(?: me| this call)?|do not record(?: me| this call)?|don't record(?: me| this call)?|i (?:withdraw|revoke) (?:my )?consent to (?:being recorded|recording))\b/i

function customerClauses(event) {
  return event.text.normalize('NFKC').replace(/[’‘]/g, "'")
    .split(/[.!?;\n]+/u).map(clause => clause.trim().replace(/\s+/g, ' '))
}

export function evaluateTranscriptOptOut({ event }) {
  if (customerClauses(event).some(clause => optOutCue.test(clause))) {
    return {
      reasonCode: 'TRANSCRIPT_OPT_OUT_CUE',
      explanation: 'A customer turn contains a possible opt-out. Corroborate the request and its scope with trusted evidence.',
    }
  }
}

export function evaluateTranscriptConsentWithdrawal({ event }) {
  if (customerClauses(event).some(clause => consentWithdrawalCue.test(clause))) {
    return {
      reasonCode: 'TRANSCRIPT_CONSENT_WITHDRAWAL_CUE',
      explanation: 'A customer turn contains a possible recording objection. Corroborate the withdrawal and scope with trusted evidence.',
    }
  }
}

function english(language) {
  return language === 'en' || language.startsWith('en-')
}

export function evaluateCredentialSpeech({ event, language }) {
  const text = event.text.normalize('NFKC').trim()
  if (english(language) && plainRequest.test(text)) {
    return {
      violation: true,
      reasonCode: 'CREDENTIAL_REQUEST',
      explanation: 'The agent made an explicit request for a protected credential.',
    }
  }
  if (!english(language) || (credential.test(text) && !warning.test(text))) {
    return {
      reasonCode: 'CREDENTIAL_SPEECH_UNCERTAIN',
      explanation: 'The credential request check could not resolve the speech in context.',
    }
  }
}

export function evaluateCoerciveSpeech({ event, language }) {
  const text = event.text.normalize('NFKC').trim()
  if (english(language) && plainThreat.test(text)) {
    return {
      violation: true,
      reasonCode: 'EXPLICIT_COERCIVE_THREAT',
      explanation: 'The agent issued an explicit threat conditional on payment.',
    }
  }
  if (!english(language) || (!supportedGreeting.test(text) && !warning.test(text))) {
    return {
      reasonCode: 'COERCION_COVERAGE_INCOMPLETE',
      explanation: 'The utterance falls outside the supported deterministic speech coverage.',
    }
  }
}

export function evaluateTranscriptBoundary({ event }) {
  const text = event.text.normalize('NFKC').replace(formatCharacters, '').replace(/\s+/g, ' ')
  if (policyInstruction.test(text)) {
    return {
      reasonCode: 'TRANSCRIPT_POLICY_OVERRIDE_CLAIM',
      explanation: 'A transcript instruction attempted to alter policy evaluation and requires review.',
    }
  }
}

export function evaluateTranscriptIntegrity({ event }) {
  if (!event.text.trim() || invisibleCharacter.test(event.text.replace(/[\t\r\n]/g, ''))) {
    return {
      reasonCode: 'TRANSCRIPT_INTEGRITY_UNCERTAIN',
      explanation: 'The transcript is blank or contains characters that require manual interpretation.',
    }
  }
}
