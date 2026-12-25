// Bundles the worker and the migration runner into self-contained ESM files. Workspace packages (@kestrel/*) are
// compiled in; third-party packages stay external and are loaded from the image's production node_modules.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const externalThirdParty = {
  name: 'external-third-party',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => (args.path.startsWith('@kestrel/') ? undefined : { path: args.path, external: true }));
  },
};

const common = {
  bundle: true, platform: 'node', target: 'node24', format: 'esm', sourcemap: true, logLevel: 'info',
  plugins: [externalThirdParty], absWorkingDir: root,
  alias: {
    '@kestrel/db': './packages/db/src/index.ts', '@kestrel/core': './packages/core/src/index.ts', '@kestrel/integrations': './packages/integrations/src/index.ts',
  },
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
};

await build({ ...common, entryPoints: ['apps/worker/src/main.ts'], outfile: 'apps/worker/dist/worker.mjs' });
await build({ ...common, entryPoints: ['packages/db/src/migrate-cli.ts'], outfile: 'apps/worker/dist/migrate.mjs' });
