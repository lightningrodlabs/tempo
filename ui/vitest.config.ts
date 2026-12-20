import { defineConfig, mergeConfig } from 'vitest/config';
import { svelteTesting } from '@testing-library/svelte/vite';
import viteConfig from './vite.config';

// The app config brings the Svelte plugin and the dedupe list, so tests load one copy of Lit and Shoelace.
export default mergeConfig(
  viteConfig,
  defineConfig({
    plugins: [svelteTesting()],
    test: {
      include: ['src/**/*.test.ts'],
      setupFiles: ['src/test/dom-shims.ts'],
      // The published elements import their own files without the .js extension, which plain Node cannot load.
      server: { deps: { inline: [/@theweave\/elements/] } },
    },
  }),
);
