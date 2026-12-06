import { readDataset } from '../simulator/dataset.js'
import { generateCalls } from '../simulator/generate.js'

export async function createWorkload({ count, seed }) {
  const sample = await readDataset('sample')
  const scenarios = sample.scenarios.filter(item => !['conflicting', 'duplicate'].includes(item.category))
  return {
    *[Symbol.iterator]() {
      for (const item of generateCalls({ ...sample, scenarios }, { count, seed })) {
        yield { ...item, expected: sample.labels.get(item.scenarioId) }
      }
    },
  }
}
