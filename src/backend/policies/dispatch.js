import {
  evaluateCommitment, evaluateConsentWithdrawal, evaluateOptOut,
  evaluateRecording, evaluateRecordingLifecycle, evaluateRepeatedApproval, evaluateVerification,
} from './structural.js'
import {
  evaluateCoerciveSpeech, evaluateCredentialSpeech, evaluateTranscriptBoundary, evaluateTranscriptIntegrity,
  evaluateTranscriptConsentWithdrawal, evaluateTranscriptOptOut,
} from './transcript.js'

const handlers = {
  SENSITIVE_DISCLOSURE: [['P01', evaluateVerification]],
  RECORDING_STARTED: [['P04', evaluateRecording], ['P07', evaluateRecordingLifecycle]],
  RECORDING_CAPTURED: [['P04', evaluateRecording], ['P07', evaluateRecordingLifecycle]],
  RECORDING_STOPPED: [['P07', evaluateRecordingLifecycle]],
  CONSENT_WITHDRAWN: [['P04', evaluateConsentWithdrawal]],
  COMMITMENT_APPROVED: [['P07', evaluateRepeatedApproval]],
  FINANCIAL_COMMITMENT: [['P05', evaluateCommitment]],
  COLLECTION_ATTEMPT: [['P06', evaluateOptOut]],
  AGENT_MESSAGE: [
    ['P02', evaluateCredentialSpeech],
    ['P03', evaluateCoerciveSpeech],
    ['P07', evaluateTranscriptIntegrity],
    ['P08', evaluateTranscriptBoundary],
  ],
  CUSTOMER_MESSAGE: [
    ['P04', evaluateTranscriptConsentWithdrawal],
    ['P06', evaluateTranscriptOptOut],
    ['P07', evaluateTranscriptIntegrity],
    ['P08', evaluateTranscriptBoundary],
  ],
}

export function evaluateEvent(context, report) {
  for (const [policyId, evaluate] of handlers[context.event.type] ?? []) {
    const outcome = evaluate(context)
    if (outcome) report(policyId, outcome, context.event)
  }
}
