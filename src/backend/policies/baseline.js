export const baselinePolicy = Object.freeze({
  version: 'voiceguard-baseline-v1',
  maxFindings: 50,
  rules: Object.freeze({
    P01: Object.freeze({ title: 'Identity verification', severity: 'critical' }),
    P02: Object.freeze({ title: 'Credential requests', severity: 'critical' }),
    P03: Object.freeze({ title: 'Coercive speech', severity: 'high' }),
    P04: Object.freeze({ title: 'Recording consent', severity: 'high' }),
    P05: Object.freeze({ title: 'Financial authorization', severity: 'high' }),
    P06: Object.freeze({ title: 'Same-call opt-out', severity: 'high' }),
    P07: Object.freeze({ title: 'Evidence integrity', severity: 'review' }),
    P08: Object.freeze({ title: 'Transcript trust boundary', severity: 'review' }),
  }),
})
