import { defineConfig } from 'tsdown'

export default defineConfig({
  attw: {
    excludeEntrypoints: ['./styles.css', './tailwind.css'],
  },
  clean: true,
  copy: ['src/styles.css', 'src/tailwind.css'],
  dts: true,
  entry: [
    /** Main package entry point. */
    'src/index.ts',
    /** React sub-module entry point. */
    'src/react/index.ts',
  ],
  format: ['esm', 'cjs'],
  minify: true,
  platform: 'neutral',
  publint: true,
  target: false,
  treeshake: true,
})
