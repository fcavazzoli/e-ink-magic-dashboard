import { defineConfig } from 'vitest/config';

// Tests of the repository configuration (not of a package). Each package runs its own tests.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
