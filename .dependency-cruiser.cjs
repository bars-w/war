/** Architecture boundaries. Gameplay logic is renderer-free; browser APIs stay behind typed ports. */
module.exports = {
  forbidden: [
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
    {
      name: 'core-is-pure',
      comment: 'core must not know app, features, rendering, UI, inputs or platforms',
      severity: 'error',
      from: { path: '^src/core/' },
      to: { path: '^src/(app|features|render|ui|input|platform|assets|resources)/' },
    },
    {
      name: 'feature-models-stay-pure',
      comment: 'Feature models outside view/ never import Three.js, rendering, UI, platform, audio or assets',
      severity: 'error',
      from: { path: '^src/features/', pathNot: '/view/' },
      to: { path: '^(three|src/(render|ui|platform|input|app|assets|audio|resources)/)' },
    },
    {
      name: 'features-do-not-import-platform',
      comment: 'Features receive platform ports from the composition root',
      severity: 'error',
      from: { path: '^src/features/' },
      to: { path: '^src/platform/' },
    },
    {
      name: 'render-stays-low-level',
      comment: 'render is a domain-agnostic kernel; feature views live in features/*/view',
      severity: 'error',
      from: { path: '^src/render/' },
      to: { path: '^src/(features|ui|app|platform|input|assets)/' },
    },
    {
      name: 'ui-does-not-import-platform-impl',
      severity: 'error',
      from: { path: '^src/ui/' },
      to: { path: '^src/platform/' },
    },
    {
      name: 'platform-contracts-are-leaves',
      severity: 'error',
      from: { path: '^src/platform/contracts/' },
      to: { path: '^(three|src/(app|features|render|ui|input|assets|platform/web)/)' },
    },
    {
      name: 'platform-impl-no-game-code',
      severity: 'error',
      from: { path: '^src/platform/web/' },
      to: { path: '^(three|src/(app|features|render|ui|input|assets|resources)/)' },
    },
    {
      name: 'no-orphans',
      severity: 'warn',
      comment: 'Type declarations, tests and the application entrypoint are allowed roots',
      from: { orphan: true, pathNot: ['\\.d\\.ts$', '\\.test\\.ts$', 'src/app/main\\.ts$'] },
      to: {},
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    includeOnly: '^src/',
    reporterOptions: { text: { highlightFocused: true } },
  },
};
