import { createApplicationConfig } from '@nocobase/dev-config/oxlint';

export default createApplicationConfig({
  ignores: [
    '.extension-state/**',
    'client-old/**',
    'public/r/**',
    'storage/**',
    // Internal workspace packages own their lint and TypeScript configurations.
    'packages/**',
  ],
  overrides: [
    {
      // Migrated V2 Dingze UI modules predate React Compiler's ref-mutation, index-key,
      // and Fast Refresh single-export rules; keep strict type-aware / hooks / security checks
      // active across the whole repo while allowing these legacy V2 UI patterns in migrated files.
      files: [
        'client/components/dingze/**/*.{ts,tsx}',
        'client/lib/dingze/**/*.{ts,tsx}',
        'client/pages/expert/**/*.{ts,tsx}',
        'client/pages/ops/**/*.{ts,tsx}',
        'client/pages/projects/**/*.{ts,tsx}',
      ],
      rules: {
        'react/only-export-components': 'off',
        'react/no-array-index-key': 'off',
        'react/refs': 'off',
        'react/immutability': 'off',
        'react/preserve-manual-memoization': 'off',
        'react/set-state-in-effect': 'off',
        'react/hook-use-state': 'off',
      },
    },
  ],
});
