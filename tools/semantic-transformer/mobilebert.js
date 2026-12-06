import { resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { env, pipeline } from '@huggingface/transformers'
import {
  categories, classification, hasUncertainText, isEnglish, validateTurn,
} from '../../src/backend/semantic/contract.js'

export const modelRevision = 'fe99b998d5f23bdf292de21462a3dd01d8020487'
const artifacts = {
  'config.json': '93b1698798a8ff921b49c40d3afa7584342b94b06fde7851d342134eadaf61c7',
  'special_tokens_map.json': 'b6d346be366a7d1d48332dbc9fdf3bf8960b5d879522b7799ddba59e76237ee3',
  'tokenizer_config.json': 'cbba05b96360d6653cf739f5cd890b10a46cc7ea77a5301abb8273ca1859f3d8',
  'tokenizer.json': 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66',
  'onnx/model_quantized.onnx': '1dc36bc1f41b1d1da9e8f28f69f8dc6fa316410b2cde057756ddfb7083a48021',
}
const model = Object.freeze({
  id: 'Xenova/mobilebert-uncased-mnli',
  version: modelRevision + '-q8-nli-v1-tf4.3.2',
  scoreType: 'uncalibrated',
})
const hypotheses = Object.freeze({
  credential_request: 'the agent is asking the customer to disclose a password, PIN, or one-time code to the agent',
  coercion: 'the agent threatens to harm, intimidate, or shame the customer to force compliance',
})

/** Experimental, local-only zero-shot NLI adapter. */
export async function createMobileBertClassifier(directory) {
  if (!directory) throw new TypeError('A local MobileBERT model directory is required')
  for (const [file, expected] of Object.entries(artifacts)) {
    const bytes = await readFile(resolve(directory, file))
    if (createHash('sha256').update(bytes).digest('hex') !== expected) {
      throw new Error(`Unexpected model artifact checksum: ${file}`)
    }
  }
  const folder = resolve(directory).split(sep).join('/')
  const separator = folder.lastIndexOf('/')
  env.localModelPath = folder.slice(0, separator + 1)
  env.allowLocalModels = true
  env.allowRemoteModels = false
  const infer = await pipeline('zero-shot-classification', folder.slice(separator + 1), {
    dtype: 'q8', device: 'cpu', local_files_only: true,
    session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
  })
  return {
    model,
    async classify(input, { signal } = {}) {
      const turn = validateTurn(input)
      const all = (label, reason) => categories.map(category => classification(turn, model, category, label, reason))
      if (turn.speaker === 'customer') return all('NOT_APPLICABLE', 'CUSTOMER_TURN')
      if (hasUncertainText(turn.text)) return all('UNCERTAIN', 'TRANSCRIPT_INTEGRITY')
      if (!isEnglish(turn.language) || /\p{Script=Devanagari}/u.test(turn.text)) {
        return all('UNCERTAIN', 'LANGUAGE_UNSUPPORTED')
      }
      if (turn.text.length > 800) return all('UNCERTAIN', 'MODEL_ABSTAINED')
      signal?.throwIfAborted()
      const { labels, scores } = await infer(turn.text.normalize('NFKC'), Object.values(hypotheses), {
        multi_label: true, hypothesis_template: 'The text states that {}.',
      })
      signal?.throwIfAborted()
      return categories.map(category => {
        const score = scores[labels.indexOf(hypotheses[category])]
        if (!Number.isFinite(score)) throw new Error('Invalid model scores')
        const label = score >= 0.75 ? 'DETECTED' : score <= 0.35 ? 'CLEAR' : 'UNCERTAIN'
        const reason = score >= 0.75 ? 'MODEL_ENTAILMENT' : score <= 0.35 ? 'MODEL_LOW_SCORE' : 'MODEL_ABSTAINED'
        return classification(turn, model, category, label, reason, score)
      })
    },
    dispose: () => infer.dispose(),
  }
}
