import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'tests/unit/**/*.test.ts',
      'apps/api/tests/integration/**/*.test.ts',
    ],
  },
});
