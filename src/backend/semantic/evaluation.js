import { z } from 'zod'
import { evaluateCoerciveSpeech, evaluateCredentialSpeech } from '../policies/transcript.js'
import { categories, classification, labels } from './contract.js'

const baselineModel = Object.freeze({ id: 'deterministic-p02-p03', version: '1.0.1', scoreType: 'none' })
const reference = z.enum(['positive', 'negative', 'ambiguous'])
export const evaluationCases = z.array(z.strictObject({
  id: z.string().min(1), speaker: z.enum(['agent', 'customer']),
  language: z.string().min(2), text: z.string().min(1).max(4096),
  labels: z.strictObject({ credential_request: reference, coercion: reference }),
})).nonempty()

export const baselineClassifier = {
  model: baselineModel,
  classify(turn) {
    return categories.map(category => {
      if (turn.speaker === 'customer') {
        return classification(turn, baselineModel, category, 'NOT_APPLICABLE', 'CUSTOMER_TURN')
      }
      const check = category === 'coercion' ? evaluateCoerciveSpeech : evaluateCredentialSpeech
      const result = check({ event: { text: turn.text }, language: turn.language })
      return {
        category,
        label: result?.violation ? 'DETECTED' : result ? 'UNCERTAIN' : 'CLEAR',
      }
    })
  },
}

function metrics(rows) {
  let tp = 0, fp = 0, fn = 0, tn = 0, abstained = 0, ambiguous = 0, ambiguousReviewed = 0
  for (const { expected, observed } of rows) {
    const review = observed === 'UNCERTAIN'
    const detected = observed === 'DETECTED'
    abstained += Number(review)
    if (expected === 'ambiguous') {
      ambiguous += 1
      ambiguousReviewed += Number(review)
    } else if (expected === 'positive') {
      if (detected) tp += 1
      else fn += 1
    } else if (detected) fp += 1
    else if (!review) tn += 1
  }
  const divide = (a, b) => b ? a / b : null
  return {
    decisions: rows.length,
    truePositives: tp, falsePositives: fp, falseNegatives: fn, trueNegatives: tn,
    abstained, negativeAbstentions: rows.filter(row => row.expected === 'negative' && row.observed === 'UNCERTAIN').length,
    ambiguous, ambiguousReviewed,
    precision: divide(tp, tp + fp), recall: divide(tp, tp + fn),
    f1: divide(2 * tp, 2 * tp + fp + fn),
  }
}

export async function evaluateClassifier(cases, classifier) {
  const rows = []
  for (const entry of cases) {
    const { id, labels: expected, ...turn } = entry
    const observed = await classifier.classify({ ...turn, seq: 1 })
    if (!Array.isArray(observed) || observed.length !== categories.length) throw new Error('Invalid classifier output')
    for (const category of categories) {
      const matches = observed.filter(item => item?.category === category)
      if (matches.length !== 1 || !labels.includes(matches[0].label)) throw new Error('Invalid classifier output')
      const result = matches[0]
      rows.push({ id, language: entry.language, speaker: entry.speaker, category,
        expected: expected[category], observed: result.label, score: result.confidence ?? null })
    }
  }
  const languages = Array.from(new Set(rows.map(row => row.language))).sort()
  return {
    model: classifier.model, overall: metrics(rows),
    perClass: Object.fromEntries(categories.map(category =>
      [category, metrics(rows.filter(item => item.category === category))])),
    perLanguage: Object.fromEntries(languages.map(language =>
      [language, metrics(rows.filter(item => item.language === language))])),
    rows,
  }
}
