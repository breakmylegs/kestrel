import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@kestrel\/db$/, replacement: r('./packages/db/src/index.ts') },
      { find: /^@kestrel\/db\/(.*)$/, replacement: r('./packages/db/src/$1') },
      { find: /^@kestrel\/core$/, replacement: r('./packages/core/src/index.ts') },
      { find: /^@kestrel\/core\/(.*)$/, replacement: r('./packages/core/src/$1') },
      { find: /^@kestrel\/integrations$/, replacement: r('./packages/integrations/src/index.ts') },
      { find: /^@kestrel\/integrations\/(.*)$/, replacement: r('./packages/integrations/src/$1') },
    ],
  },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts', 'tests/security/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 120_000,
    pool: 'forks',
    env: { NODE_ENV: 'test', KESTREL_TEST: '1' },
  },
});
