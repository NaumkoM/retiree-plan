import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    // The build copies the tests beside the sources into dist, where they cannot run.
    exclude: [...configDefaults.exclude, 'dist/**'],
    setupFiles: ['./tests/setup.ts'],
  },
});
