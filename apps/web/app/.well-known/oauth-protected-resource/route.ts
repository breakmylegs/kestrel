import { config } from '@kestrel/core';
import { MCP_SCOPES } from '@/lib/server/mcp';

export const dynamic = 'force-dynamic';

// RFC 9728 protected resource metadata for the optional MCP endpoint. 404 while MCP is disabled.
export function GET() {
  const c = config();
  if (c.MCP_ENABLED !== 'true') return new Response('Not found', { status: 404 });
  const base = c.APP_PUBLIC_URL.replace(/\/$/, '');
  return Response.json({
    resource: `${base}/mcp`,
    authorization_servers: [c.OIDC_ISSUER],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: c.APP_NAME,
  }, { headers: { 'cache-control': 'no-store' } });
}
