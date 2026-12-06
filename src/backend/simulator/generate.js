import { syntheticCall } from '../cli/synthetic-fixtures.js'

export function seededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = Math.imul(state ^ (state >>> 15), state | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function materialize(scenario, { callId = scenario.id, language = scenario.language ?? 'en', random } = {}) {
  const events = scenario.events.map((event, index) => ({
    event: structuredClone(event), index,
  }))
  if (random) {
    // Vary filler placement without changing the authored ordering or omission semantics.
    const fillers = ['Understood.', 'Thanks.', 'I am listening.']
    const position = Math.floor(random() * (events.length + 1))
    const text = fillers[Math.floor(random() * fillers.length)]
    events.splice(position, 0, { event: { type: 'CUSTOMER_MESSAGE', text } })
  }
  const call = syntheticCall(events.map(item => item.event), {
    callId, complete: scenario.complete ?? true,
  })
  call.language = language
  const positionOf = index => events.findIndex(item => item.index === index) + 1
  const first = positionOf(0)
  const second = positionOf(1)
  if (scenario.sequenceConflict) call.events[second].seq = call.events[first].seq
  if (scenario.invertEvents) {
    [call.events[first], call.events[second]] = [call.events[second], call.events[first]]
  }
  const omitted = new Set((scenario.dropEvents ?? []).map(index => positionOf(index) + 1))
  const excludedSequences = (scenario.untrustedEvents ?? []).map(index => positionOf(index) + 1)
  call.events = call.events.filter(event => !omitted.has(event.seq))

  return {
    scenarioId: scenario.id,
    category: scenario.category,
    call,
    copies: scenario.repeat ?? 1,
    excludedSequences,
  }
}

export function* generateCalls(dataset, { seed = 41204, count = dataset.scenarios.length, category } = {}) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff ||
      !Number.isInteger(count) || count < 1 || count > 1000000) {
    throw new RangeError('Use a uint32 seed and a count from 1 to 1000000')
  }
  const pool = dataset.scenarios.filter(entry => !entry.diagnostic && (!category || entry.category === category))
  if (pool.length === 0) throw new RangeError('No matching scenarios in this split')
  const random = seededRandom(seed)
  let order
  for (let index = 0; index < count; index += 1) {
    if (index % pool.length === 0) {
      order = [...pool]
      for (let offset = order.length - 1; offset > 0; offset -= 1) {
        const other = Math.floor(random() * (offset + 1))
        ;[order[offset], order[other]] = [order[other], order[offset]]
      }
    }
    const scenario = order[index % pool.length]
    yield materialize(scenario, {
      callId: `sim-${dataset.split}-${seed}-${category ?? 'all'}-${index}`,
      random,
    })
  }
}
