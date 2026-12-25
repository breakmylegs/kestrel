import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { config } from '@kestrel/core';
import { boot } from '@/lib/server/runtime';
import { authenticate, buildServer } from '@/lib/server/mcp';
import { rateLimit } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

const notFound = () => new Response('Not found', { status: 404 });

function unauthorized() {
  const base = config().APP_PUBLIC_URL.replace(/\/$/, '');
  return new Response(JSON.stringify({ error: 'invalid_token', error_description: 'A valid access token for Kestrel is required.' }), {
    status: 401,
    headers: { 'content-type': 'application/json', 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource", scope="kestrel:read"` },
  });
}

/** Stateless Streamable HTTP: one server per request, JSON responses, no session state kept between calls. */
async function handle(req: Request) {
  if (config().MCP_ENABLED !== 'true') return notFound();
  const { db, workspaceId } = await boot();
  const auth = await authenticate(db, workspaceId, req.headers.get('authorization'));
  if (!auth) return unauthorized();
  if (!(await rateLimit(`mcp:${auth.actor.userId}`, 60, 60))) return new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '60' } });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  const server = buildServer(db, auth);
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    void server.close();
  }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
