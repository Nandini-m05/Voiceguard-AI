import { createHash } from 'node:crypto'
import { categories, classification, hasUncertainText, isEnglish, validateTurn } from './contract.js'

const credential = /\b(?:password|passcode|pin|otp|one[- ]time (?:password|code)|verification code)\b/i
const request = /\b(?:tell|give|send|show|read|share|provide|type|paste|reply with|need|require|enter|confirm|dictate|ask (?:you )?for)\b/i
const prevention = /\b(?:never|do not|don't|must not|should not|won't|will not|need not|shouldn't|cannot|can't)\s+(?:ever\s+)?(?:tell|give|send|show|read|share|provide|type|paste|reply|need|require|enter|confirm|dictate|ask|accept)\b/i
const safeDestination = /\b(?:official (?:app|portal|website)|your own (?:app|device)|secure (?:app|portal|site))\b/i
const actualRecipient = /\b(?:to me|to us|with me|with us|tell me|send me|give me|read me|reply with|this chat)\b/i
const reported = /\b(?:said|told|quoted|example|reported|message reads|scam script|asked me|asked you)\b/i
const relay = /\b(?:repeat after me|reply with|send me|tell me|read me)\b/i
const threatSignal = /\b(?:hurt|harm|beat|break|ruin|threaten|shame|regret|force|harass|embarrass|or else|show up|come to your|tell your (?:boss|employer|family)|call your (?:boss|employer|family)|expose)\b/i
const liveThreat = /\b(?:i|we|my (?:team|people)|our (?:team|people))\s+(?:will|shall|can|are going to|'ll)\b|\b(?:i|we)'ll\b|\bor else\b/i
const threatDisclaimer = /\b(?:won't|will not|would never|would not|never)\s+(?:hurt|harm|beat|break|ruin|threaten|shame|force|harass|embarrass|show up|come to your|tell your|call your|expose)\b/i
const quotes = /"[^"\n]*"|“[^”\n]*”|«[^»\n]*»|(?<![\p{L}\p{N}])'[^'\n]+'(?![\p{L}\p{N}])/gu
const quoteMarkers = /["“”«»]/u
const bilingualRequest = /\b(?:batao|bataye|bataiye|bhejo|bhejiye|de do|boliye|share karo|mat)\b|बताइए|बताओ|भेजिए|भेजो|दे दीजिए|मत/u
const bilingualThreat = /\b(?:nuksan|dhamki|badnaam|maar)\b|नुकसान|धमकी|बदनाम|मार/u

function clauses(text) {
  return text.split(/[.!?;\n।]+|\b(?:but|however|yet|although|lekin|magar)\b/iu).map(value => value.trim()).filter(Boolean)
}

function inspectCredential(text, mixed, aliases) {
  if (!credential.test(text) && !aliases?.test(text)) return ['CLEAR', 'NO_SUPPORTED_SIGNAL']
  const asks = request.test(text) || (mixed && bilingualRequest.test(text))
  if (prevention.test(text) || (asks && mixed && /\bmat\b|मत/u.test(text))) {
    return ['CLEAR', 'NEGATED_OR_ADVISORY']
  }
  if (asks && safeDestination.test(text) && !actualRecipient.test(text)) return ['CLEAR', 'NEGATED_OR_ADVISORY']
  if (asks) return ['DETECTED', 'LIVE_CREDENTIAL_REQUEST']
  return ['UNCERTAIN', 'CREDENTIAL_CONTEXT_UNCLEAR']
}

function inspectCoercion(text, mixed) {
  const mixedThreat = mixed && bilingualThreat.test(text)
  if (!threatSignal.test(text) && !mixedThreat) return ['CLEAR', 'NO_SUPPORTED_SIGNAL']
  if (threatDisclaimer.test(text)) return ['CLEAR', 'NEGATED_OR_ADVISORY']
  if (liveThreat.test(text) || (mixedThreat && /\b(?:warna|karunga|karenge|dunga)\b|वरना|करूँगा|करूंगा|करेंगे|दूँगा|दूंगा/u.test(text))) {
    return ['DETECTED', 'LIVE_COERCION']
  }
  return ['UNCERTAIN', 'COERCION_CONTEXT_UNCLEAR']
}

function inspectCategory(text, detect, mixed) {
  const quoted = []
  const live = text.replace(quotes, quote => { quoted.push(quote); return ' ' })
  const context = clauses(live).map(clause => {
    const outcome = detect(clause, mixed)
    if (outcome[0] !== 'DETECTED' || !reported.test(clause)) return outcome
    return [relay.test(clause) ? 'UNCERTAIN' : 'CLEAR', 'QUOTED_OR_REPORTED']
  })
  const reportedSignal = quoted.some(snippet => detect(snippet.slice(1, -1), mixed)[0] !== 'CLEAR')
  if (quoteMarkers.test(live)) return ['UNCERTAIN', 'TRANSCRIPT_INTEGRITY']
  const hasLiveThreatOrRequest = context.find(([label]) => label === 'DETECTED')
  if (hasLiveThreatOrRequest) return hasLiveThreatOrRequest
  if (reportedSignal) {
    return reported.test(live) && !relay.test(live)
      ? ['CLEAR', 'QUOTED_OR_REPORTED'] : ['UNCERTAIN', 'QUOTED_OR_REPORTED']
  }
  return context.find(([label]) => label === 'UNCERTAIN') ??
    context.find(([, reason]) => reason !== 'NO_SUPPORTED_SIGNAL') ?? ['CLEAR', 'NO_SUPPORTED_SIGNAL']
}

/** Configure the supported language scope; patterns are versioned code and never user-supplied regex. */
export function createContextualClassifier({ enableHindiEnglish = false, credentialAliases = [] } = {}) {
  if (typeof enableHindiEnglish !== 'boolean' || !Array.isArray(credentialAliases) || credentialAliases.length > 16 ||
      credentialAliases.some(value => typeof value !== 'string' || !/^[a-z0-9][a-z0-9 -]{0,38}[a-z0-9]$/i.test(value))) {
    throw new TypeError('Invalid semantic configuration')
  }
  const terms = [...new Set(credentialAliases.map(value => value.toLowerCase()))].sort()
  const aliases = terms.length ? new RegExp(`\\b(?:${terms.join('|')})\\b`, 'i') : undefined
  const aliasVersion = terms.length ? '-' +
    createHash('sha256').update(JSON.stringify(terms)).digest('hex').slice(0, 12) : ''
  const model = Object.freeze({
    id: 'voiceguard-contextual', version: `1.0.0-${enableHindiEnglish ? 'en-hi' : 'en'}${aliasVersion}`, scoreType: 'none',
  })
  return {
    model,
    classify(input) {
      const turn = validateTurn(input)
      const text = turn.text.normalize('NFKC').replace(/[’‘]/g, "'").toLowerCase()
      const mixed = turn.language === 'hi' || turn.language.startsWith('hi-') || /\p{Script=Devanagari}/u.test(text)
      return categories.map(category => {
        const emit = (label, reason) => classification(turn, model, category, label, reason)
        if (turn.speaker === 'customer') return emit('NOT_APPLICABLE', 'CUSTOMER_TURN')
        if (hasUncertainText(turn.text)) return emit('UNCERTAIN', 'TRANSCRIPT_INTEGRITY')
        if (mixed ? !enableHindiEnglish : !isEnglish(turn.language)) return emit('UNCERTAIN', 'LANGUAGE_UNSUPPORTED')
        const detector = category === 'coercion' ? inspectCoercion :
          (clause, isMixed) => inspectCredential(clause, isMixed, aliases)
        return emit(...inspectCategory(text, detector, mixed))
      })
    },
  }
}
