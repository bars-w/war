/** Architecture boundaries. Gameplay logic is renderer-free; SDKs stay behind contracts. */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'core-is-pure',
      comment: 'core must not know features, rendering, UI, inputs, devices, animation or platforms',
      severity: 'error',
      from: { path: '^src/core/' },
      to: { path: '^src/(app|features|render|ui|input|device|platform|animation|assets)/' },
    },
    {
      name: 'feature-models-stay-pure',
      comment:
        'Feature models (everything outside view/) never import Three.js, rendering, UI, platform, audio or assets',
      severity: 'error',
      from: { path: '^src/features/', pathNot: '/view/' },
      to: { path: '^(three|src/(render|ui|platform|input|device|app|animation|assets|audio|resources)/)' },
    },
    {
      name: 'features-do-not-import-platform',
      comment: 'Features receive platform contracts/services explicitly from the composition root',
      severity: 'error',
      from: { path: '^src/features/' },
      to: { path: '^src/platform/' },
    },
    {
      name: 'render-stays-low-level',
      severity: 'error',
      comment: 'render is a domain-agnostic kernel; feature views live in features/*/view',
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
      to: {
        path: '^(three|src/(app|features|render|ui|input|device|animation|assets|platform/(web|testing))/)',
      },
    },
    {
      name: 'platform-impl-no-game-code',
      severity: 'error',
      from: { path: '^src/platform/(web|testing)/' },
      to: { path: '^(three|src/(app|features|render|ui|input|device|animation|assets)/)' },
    },
    {
      name: 'no-orphans',
      severity: 'warn',
      comment:
        'Type declarations, tests, entrypoint, the opt-in test bridge and reusable optional services are allowed roots',
      from: {
        orphan: true,
        pathNot: [
          '\\.d\\.ts$',
          '\\.test\\.ts$',
          'src/app/main\\.ts$',
          'src/platform/services/(AuthenticationService|PurchaseService)\\.ts$',
        ],
      },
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
