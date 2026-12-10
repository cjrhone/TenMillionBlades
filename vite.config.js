import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build` makes a normal static site in dist/.
// `npm run build:single` inlines everything into one dist-single/index.html (that is how the artifact is published).
export default defineConfig(({ mode }) => ({
  base: './',
  build: mode === 'single'
    ? { outDir: 'dist-single', assetsInlineLimit: 1e9, cssCodeSplit: false }
    : { outDir: 'dist' },
  plugins: mode === 'single' ? [viteSingleFile()] : []
}));
