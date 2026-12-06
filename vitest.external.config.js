import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['tests/integration/durable-audit.integration.js'], environment: 'node', testTimeout: 30000 },
})
