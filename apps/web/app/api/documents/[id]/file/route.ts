import { documents } from '@kestrel/core';
import { query } from '@/lib/server/http';
import { boot } from '@/lib/server/runtime';

export const dynamic = 'force-dynamic';

function disposition(kind: 'inline' | 'attachment', name: string) {
  const safe = documents.safeFilename(name);
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

// Streams the decrypted original. Served in a sandbox (no scripts, no same-origin access) and never sniffed.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return query(async (ctx) => {
    const { id } = await params;
    const download = new URL(req.url).searchParams.get('download') === '1';
    const { db } = await boot();
    const doc = await documents.getDocumentForActor(db, ctx.actor, id, download ? 'download' : 'view');
    const bytes = await documents.readDocumentBytes(doc);
    const inline = !download && doc.mimeType === 'application/pdf';
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': doc.mimeType === 'text/plain' ? 'text/plain; charset=utf-8' : doc.mimeType,
        'content-length': String(bytes.length),
        'content-disposition': disposition(inline ? 'inline' : 'attachment', doc.originalFilename),
        'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store, private',
        'x-frame-options': 'SAMEORIGIN',
        'cross-origin-resource-policy': 'same-origin',
      },
    });
  });
}
