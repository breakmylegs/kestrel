import { NextResponse } from 'next/server';
import { documents, config, ValidationError } from '@kestrel/core';
import { mutation, readLimited } from '@/lib/server/http';
import { boot } from '@/lib/server/runtime';

export const dynamic = 'force-dynamic';

// Multipart CV upload. The body is read with a hard size cap before parsing; the service then quarantines, hashes,
// sniffs, scans and encrypts the file.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return mutation(req, async (ctx) => {
    const { id } = await params;
    const raw = await readLimited(req, config().UPLOAD_MAX_BYTES + 256 * 1024);
    const form = await new Response(new Uint8Array(raw), { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string') throw new ValidationError('Choose a file to upload.');
    const docType = (form?.get('docType') as string | null) === 'other' ? 'other' : 'cv';
    const { db } = await boot();
    const doc = await documents.uploadDocument(db, ctx.actor, id, { name: file.name, type: file.type, data: Buffer.from(await file.arrayBuffer()) }, docType);
    return NextResponse.json({ id: doc.id, version: doc.version, filename: doc.originalFilename });
  });
}
