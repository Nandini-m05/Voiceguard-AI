import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { sha256 } from '../engine/contract.js'
import { createContextualClassifier } from '../semantic/contextual.js'
import { baselineClassifier, evaluateClassifier, evaluationCases } from '../semantic/evaluation.js'

const { values } = parseArgs({ options: {
  split: { type: 'string', default: 'held-out' },
  'model-dir': { type: 'string' },
} })
const sources = {
  development: '../../../fixtures/semantic/development.json',
  'held-out': '../../../fixtures/held-out/semantic.json',
}
if (!Object.hasOwn(sources, values.split)) throw new RangeError('Use development or held-out')
const source = await readFile(new URL(sources[values.split], import.meta.url), 'utf8')
const cases = evaluationCases.parse(JSON.parse(source))
if (new Set(cases.map(item => item.id)).size !== cases.length) throw new Error('Duplicate evaluation IDs')

const reports = []
reports.push(await evaluateClassifier(cases, baselineClassifier))
reports.push(await evaluateClassifier(cases, createContextualClassifier({ enableHindiEnglish: true })))
if (values['model-dir']) {
  const { createMobileBertClassifier } = await import('../../../tools/semantic-transformer/mobilebert.js')
  const model = await createMobileBertClassifier(values['model-dir'])
  try {
    reports.push(await evaluateClassifier(cases, model))
  } finally {
    await model.dispose()
  }
}
console.log(JSON.stringify({ split: values.split, cases: cases.length, datasetSha256: sha256(source), reports }, null, 2))
