export const dynamic = 'force-dynamic';

// Release metadata baked in at image build time. No secrets or infrastructure details.
export function GET() {
  return Response.json({
    app: 'kestrel',
    version: process.env.KESTREL_VERSION ?? '0.1.0',
    commit: process.env.KESTREL_COMMIT ?? 'dev',
    builtAt: process.env.KESTREL_BUILT_AT ?? null,
    environment: process.env.KESTREL_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
    colour: process.env.KESTREL_COLOUR ?? null,
  }, { headers: { 'cache-control': 'no-store' } });
}
