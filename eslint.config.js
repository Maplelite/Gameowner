import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'location',
  'HTMLElement',
];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.vite/**',
      'backups/**',
      'tests/fixtures/lint-modules/**',
      // Third-party art packs and their tool files (Tiled .tsx is XML).
      'assets/**',
      'packages/client-web/public/assets/**',
      'tests/.tmp/**',
      'site/preview/**',
      // Painter is plain JavaScript in its own style (W0k).
      'packages/painter/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
    },
  },
  {
    files: [
      'packages/client-web/src/**',
      'packages/editor/src/**',
      'site/client.js',
      // The game's own website: plain browser JavaScript, no build step.
      'packages/site/**/*.js',
    ],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // client-core runs headless and on every platform: zero DOM or React (design 2.8).
    files: ['packages/client-core/src/**'],
    languageOptions: { globals: {} },
    rules: {
      'no-restricted-globals': ['error', ...DOM_GLOBALS],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-dom', 'react/*', 'zustand', 'three'],
              message: 'client-core has no DOM, React or renderer imports.',
            },
          ],
        },
      ],
    },
  },
  {
    // Modules reach the engine only through the SDK (design 2.2). tools/module-lint checks the rest.
    files: ['modules/*/src/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@mmorpg/core',
                '@mmorpg/core/*',
                '@mmorpg/shared',
                '@mmorpg/client-core',
                '@mmorpg/sdk/*',
              ],
              message: 'Modules import only @mmorpg/sdk.',
            },
          ],
        },
      ],
    },
  },
);
