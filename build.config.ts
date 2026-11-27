import { defineBuildConfig } from 'unbuild'

export default defineBuildConfig({
  entries: [
    { input: 'src/module', name: 'module' },
    { input: 'src/core/index', name: 'core/index' },
    { input: 'src/core/python', name: 'core/python' },
    { input: 'src/core/init', name: 'core/init' },
    { input: 'src/types', name: 'types' },
    { input: 'src/cli/args', name: 'cli/args' },
    {
      input: 'src/runtime',
      name: 'runtime',
      builder: 'mkdist',
      outDir: 'dist/runtime',
      format: 'esm',
      ext: 'mjs',
    },
  ],
  declaration: true,
  clean: true,
  rollup: {
    emitCJS: false,
    inlineDependencies: true,
  },
  // `@nuxt/kit` is a runtime dependency; bundler type trees (vite/esbuild) are
  // external so declaration rollup only emits this package's own signatures.
  externals: [
    '@nuxt/kit',
    'nuxt',
    'vite',
    'esbuild',
    '@nuxt/schema',
    'unplugin',
    'webpack',
    'rollup',
    'listhen',
    'ofetch',
    'h3',
    '#imports',
    '#app',
  ],
})
