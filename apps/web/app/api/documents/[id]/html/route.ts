import { documents, ValidationError } from '@kestrel/core';
import { query } from '@/lib/server/http';
import { boot } from '@/lib/server/runtime';

export const dynamic = 'force-dynamic';

// DOCX rendered as sanitised HTML (no scripts, styles, links, images or attributes), served with a sandbox CSP so
// even a sanitiser bypass could not run script or reach the app's origin.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return query(async (ctx) => {
    const { id } = await params;
    const { db } = await boot();
    const doc = await documents.getDocumentForActor(db, ctx.actor, id, 'view');
    if (doc.mimeType !== documents.ALLOWED.docx) throw new ValidationError('Only Word documents have an HTML preview.');
    const html = await documents.docxToSafeHtml(await documents.readDocumentBytes(doc));
    const page = `<!doctype html><html><head><meta charset="utf-8"><style>body{font:14px/1.55 system-ui,sans-serif;color:#101828;margin:24px;max-width:72ch}h1,h2,h3{font-weight:700;margin:.9em 0 .3em}p{margin:0 0 .6em}table{border-collapse:collapse}td,th{border:1px solid #e4e7ec;padding:4px 6px}</style></head><body>${html}</body></html>`;
    return new Response(page, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        'x-content-type-options': 'nosniff', 'cache-control': 'no-store, private', 'x-frame-options': 'SAMEORIGIN',
      },
    });
  });
}
