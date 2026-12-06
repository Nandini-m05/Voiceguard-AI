import { createHistogram } from 'node:perf_hooks'
import { cpus, platform, release, totalmem } from 'node:os'

export function timer() {
  const histogram = createHistogram()
  return {
    record(ms) {
      if (!Number.isFinite(ms) || ms < 0) throw new Error('Missing or invalid benchmark timing')
      histogram.record(Math.max(1, Math.round(ms * 1e6)))
    },
    summary() {
      return histogram.count ? {
        count: histogram.count,
        p50: histogram.percentile(50) / 1e6, p95: histogram.percentile(95) / 1e6,
        p99: histogram.percentile(99) / 1e6, max: histogram.max / 1e6,
      } : null
    },
  }
}

const critical = new Set(['P01', 'P02'])
export function quality() {
  let match = 0, tp = 0, fp = 0, fn = 0, criticalFalseNegatives = 0, reviewed = 0
  return {
    record(expected, verdict, confirmed) {
      const observed = new Set(confirmed)
      const wanted = new Set(expected.confirmedPolicies)
      match += Number(expected.expected === verdict && [...wanted].every(rule => observed.has(rule)) &&
        observed.size === wanted.size)
      reviewed += Number(verdict === 'REVIEW_REQUIRED')
      for (const rule of wanted) {
        if (observed.has(rule)) tp += 1
        else {
          fn += 1
          if (critical.has(rule)) criticalFalseNegatives += 1
        }
      }
      for (const rule of observed) if (!wanted.has(rule)) fp += 1
    },
    summary(count) {
      const ratio = (a, b) => b ? a / b : null
      return { matched: match, reviewCoverage: ratio(reviewed, count),
        truePositives: tp, falsePositives: fp, falseNegatives: fn, criticalFalseNegatives,
        precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn), f1: ratio(2 * tp, 2 * tp + fp + fn) }
    },
  }
}

export function environment() {
  const processors = cpus()
  return {
    node: process.version, platform: platform(), release: release(), architecture: process.arch,
    cpu: processors[0]?.model, logicalCPUs: processors.length, physicalMemoryBytes: totalmem(),
    sourceRevision: process.env.VG_SOURCE_REVISION || null,
  }
}
