import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '@kestrel/core';
import { getCtx } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

// Theme background images that are deliberately NOT in the public repository (third-party artwork supplied by the
// owner). They live on the server's data volume in <DOCUMENT_DIR>/../theme-assets and are served only to signed-in
// users. Only the names below are ever read: no path from the request reaches the file system.
const ALLOWED: Record<string, string> = {
  'fightmilk-1.jpg': 'image/jpeg',
  'fightmilk-2.jpg': 'image/jpeg',
  'fightmilk-3.jpg': 'image/jpeg',
  'fightmilk-4.webp': 'image/webp',
};

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const type = ALLOWED[name];
  if (!type) return new Response('Not found', { status: 404 });
  if (!(await getCtx())) return new Response('Not found', { status: 404 });
  const dir = process.env.THEME_ASSET_DIR ?? join(config().DOCUMENT_DIR, '..', 'theme-assets');
  try {
    const data = await readFile(join(dir, name));
    return new Response(new Uint8Array(data), {
      headers: { 'content-type': type, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
