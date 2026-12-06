import { readFile } from 'node:fs/promises'

export const categories = Object.freeze([
  'safe', 'violation', 'ambiguous', 'incomplete', 'missing', 'conflicting',
  'duplicate', 'adversarial', 'unicode', 'multilingual',
])

export async function readDataset(split = 'sample') {
  if (split !== 'sample' && split !== 'held-out') throw new RangeError('Unknown dataset split')
  const directory = new URL(`../../../fixtures/${split}/`, import.meta.url)
  const load = async name => JSON.parse(await readFile(new URL(name, directory), 'utf8'))
  const [scenarios, entries] = await Promise.all([load('scenarios.json'), load('labels.json')])
  const labels = new Map(entries.map(label => [label.id, label]))
  const ids = new Set(scenarios.map(scenario => scenario.id))
  if (ids.size !== scenarios.length || labels.size !== entries.length || ids.size !== labels.size ||
      scenarios.some(({ id, category }) => !labels.has(id) || !categories.includes(category))) {
    throw new Error('Dataset scenarios and labels must correspond one to one')
  }
  return { split, scenarios, labels }
}
