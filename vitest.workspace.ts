import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
  {
    test: {
      name: 'unit',
      include: ['apps/**/*.unit.test.ts', 'packages/**/*.unit.test.ts', 'tests/unit/**/*.test.ts'],
      environment: 'node'
    }
  },
  {
    test: {
      name: 'integration',
      include: ['tests/integration/**/*.test.ts'],
      environment: 'node',
      testTimeout: 30000,
      hookTimeout: 30000,
      fileParallelism: false
    }
  }
]);
