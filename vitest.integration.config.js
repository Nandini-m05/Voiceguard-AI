import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/integration/phase2.integration.js'],
    environment: 'node',
    testTimeout: 30000,
  },
})
