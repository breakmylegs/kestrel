'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Panel, StatusBadge, EmptyState, Button, buttonClass, AlertBanner, cx } from '@/components/ui/primitives';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/client/api';
import { fmtDateTime } from '@/lib/format';

type Doc = {
  id: string; docType: string; version: number; originalFilename: string; mimeType: string; sizeBytes: number; sha256: string; uploadedAt: string; scanResult: string; extractionStatus: string;
  extractionError: string | null; supersededById: string | null; retentionState: string; uploadedByName: string | null; pageMap: { page: number; paragraph: number; text: string }[];
};

const SCAN: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = { clean: { label: 'Scanned clean', tone: 'ok' }, skipped: { label: 'Not scanned (scanner off)', tone: 'warn' }, pending: { label: 'Scan pending', tone: 'neutral' }, error: { label: 'Scan error', tone: 'danger' }, infected: { label: 'Rejected', tone: 'danger' } };
const EXTRACT: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = { complete: { label: 'Text extracted', tone: 'ok' }, pending: { label: 'Extracting text', tone: 'neutral' }, needs_review: { label: 'Needs manual review', tone: 'warn' }, failed: { label: 'Extraction failed', tone: 'danger' } };
const kind = (m: string) => (m.includes('pdf') ? 'PDF' : m.includes('word') ? 'DOCX' : 'Text');
const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function CvTab({ candidateId, docs, selected, canUpload, canDownload, tz }: { candidateId: string; docs: Doc[]; selected: string | null; canUpload: boolean; canDownload: boolean; tz: string }) {
  const doc = docs.find((d) => d.id === selected) ?? docs.find((d) => !d.supersededById) ?? docs[0] ?? null;
  const router = useRouter();
  const pending = docs.some((d) => d.extractionStatus === 'pending');
  useEffect(() => { if (!pending) return; const t = setInterval(() => router.refresh(), 3000); return () => clearInterval(t); }, [pending, router]);

  return (
    <div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        {canUpload && <UploadCard candidateId={candidateId} />}
        <Panel title="Versions" subtitle="Originals are kept unchanged; a new upload becomes the current CV">
          {docs.length === 0 ? <EmptyState compact title="No CV yet" body="Upload a PDF, DOCX or plain text CV. It is scanned, encrypted and its text extracted locally." /> : (
            <ul className="divide-y divide-line">
              {docs.map((d) => (
                <li key={d.id}>
                  <Link href={`/people/${candidateId}?tab=cvs&doc=${d.id}`} aria-current={d.id === doc?.id ? 'true' : undefined} className={cx('block px-4 py-2.5 hover:bg-subtle', d.id === doc?.id && 'bg-selected')}>
                    <span className="flex items-center gap-2"><Icon name="document" size={16} className="text-muted" /><span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{d.originalFilename}</span><span className="text-[11.5px] text-muted">v{d.version}</span></span>
                    <span className="mt-1 flex flex-wrap gap-1"><StatusBadge tone={(SCAN[d.scanResult] ?? SCAN.pending!).tone}>{(SCAN[d.scanResult] ?? SCAN.pending!).label}</StatusBadge><StatusBadge tone={(EXTRACT[d.extractionStatus] ?? EXTRACT.pending!).tone}>{(EXTRACT[d.extractionStatus] ?? EXTRACT.pending!).label}</StatusBadge>{d.supersededById && <StatusBadge tone="neutral">Superseded</StatusBadge>}{d.retentionState !== 'active' && <StatusBadge tone="danger">Purged</StatusBadge>}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {doc ? (
        <Panel title={doc.originalFilename} subtitle={`${kind(doc.mimeType)} · v${doc.version} · ${size(doc.sizeBytes)} · uploaded ${fmtDateTime(doc.uploadedAt, tz)}${doc.uploadedByName ? ` by ${doc.uploadedByName}` : ''}`}
          actions={doc.retentionState === 'active' && <>
            <a href={`/api/documents/${doc.id}/file`} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'sm')}><Icon name="external" size={16} />Open original</a>
            {canDownload && <a href={`/api/documents/${doc.id}/file?download=1`} className={buttonClass('secondary', 'sm')}><Icon name="download" size={16} />Download</a>}
          </>}>
          <div className="flex flex-col gap-3 p-4">
            <p className="text-[11.5px] text-muted">SHA-256 <span className="font-mono">{doc.sha256.slice(0, 16)}…</span> · Opening or downloading the original is recorded in the audit log.</p>
            {doc.retentionState !== 'active' ? <AlertBanner tone="danger" title="This file was deleted">Its encryption key was destroyed under the retention policy.</AlertBanner> : <Viewer doc={doc} />}
          </div>
        </Panel>
      ) : (
        <Panel><EmptyState illustration="secure-data" title="No document selected" body="Upload a CV to preview it here." /></Panel>
      )}
    </div>
  );
}

function Viewer({ doc }: { doc: Doc }) {
  const [view, setView] = useState<'text' | 'rendered'>('text');
  const [html, setHtml] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const isDocx = doc.mimeType.includes('word');
  useEffect(() => {
    if (view !== 'rendered' || !isDocx || html !== null) return;
    fetch(`/api/documents/${doc.id}/html`, { credentials: 'same-origin' }).then(async (r) => r.ok ? setHtml(await r.text()) : setErr('The preview could not be produced. Open the original instead.')).catch(() => setErr('The preview could not be loaded.'));
  }, [view, isDocx, doc.id, html]);
  // Jump to and highlight the paragraph an evidence link points at.
  useEffect(() => { const h = window.location.hash; if (h) document.getElementById(h.slice(1))?.scrollIntoView({ block: 'center' }); }, []);
  const pages = [...new Set(doc.pageMap.map((b) => b.page))];

  return (
    <>
      {(isDocx) && (
        <div role="tablist" aria-label="Preview type" className="flex gap-1 self-start rounded-lg border border-line bg-subtle p-0.5 text-[12.5px] font-semibold">
          <button role="tab" aria-selected={view === 'text'} onClick={() => setView('text')} className={cx('rounded-md px-2.5 py-1', view === 'text' ? 'bg-surface text-ink shadow-xs' : 'text-muted')}>Extracted text</button>
          <button role="tab" aria-selected={view === 'rendered'} onClick={() => setView('rendered')} className={cx('rounded-md px-2.5 py-1', view === 'rendered' ? 'bg-surface text-ink shadow-xs' : 'text-muted')}>Formatted preview</button>
        </div>
      )}
      {doc.extractionStatus === 'needs_review' && <AlertBanner tone="warn" title="Needs manual review">{doc.extractionError ?? 'Little or no readable text was found (possibly a scanned image). Open the original to read it.'}</AlertBanner>}
      {doc.extractionStatus === 'failed' && <AlertBanner tone="danger" title="Text could not be extracted">The original is stored safely. Open it to read the CV; AI assessment needs readable text.</AlertBanner>}
      {doc.extractionStatus === 'pending' && <p role="status" className="text-[13px] text-muted">Extracting text locally. This page refreshes on its own.</p>}
      {view === 'rendered' && isDocx ? (
        err ? <p role="alert" className="text-[13px] text-danger">{err}</p> : html === null ? <div className="k-skeleton h-96" /> :
          <iframe title={`Formatted preview of ${doc.originalFilename}`} sandbox="" srcDoc={html} className="h-[70vh] w-full rounded-lg border border-line bg-white" />
      ) : doc.pageMap.length ? (
        <div className="max-h-[72vh] overflow-y-auto rounded-lg border border-line bg-subtle p-4">
          {pages.map((pg) => (
            <section key={pg} aria-label={`Page ${pg}`} className="mb-4 last:mb-0">
              {pages.length > 1 && <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-faint">Page {pg}</p>}
              {doc.pageMap.filter((b) => b.page === pg).map((b) => (
                <p key={`${b.page}-${b.paragraph}`} id={`p${b.page}-${b.paragraph}`} className="group mb-2 scroll-mt-24 rounded-md px-2 py-1 text-[13.5px] leading-relaxed text-ink target:bg-ok-bg target:ring-1 target:ring-ok/30">
                  <span className="mr-2 select-none text-[10.5px] font-semibold text-faint tabular">p{b.page}·{b.paragraph}</span>{b.text}
                </p>
              ))}
            </section>
          ))}
        </div>
      ) : doc.extractionStatus === 'complete' ? <p className="text-[13px] text-muted">No text paragraphs were found.</p> : null}
      {doc.mimeType.includes('pdf') && <p className="text-[12px] text-muted">The original PDF opens in a separate sandboxed tab. Evidence links point at the paragraph numbers shown above.</p>}
    </>
  );
}

function UploadCard({ candidateId }: { candidateId: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const toast = useToast();
  return (
    <Panel id="upload" title="Upload CV" subtitle="PDF, DOCX or plain text, up to 15 MB">
      <form className="flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); if (!file) return; start(async () => {
        setErr(null);
        const fd = new FormData(); fd.set('file', file);
        try {
          const r = await api<{ id: string; version: number }>(`/api/candidates/${candidateId}/documents`, { form: fd });
          toast({ tone: 'ok', title: `CV uploaded (v${r.version})`, body: 'Scanned and stored encrypted. Text extraction is running.' });
          setFile(null); if (input.current) input.current.value = '';
          router.push(`/people/${candidateId}?tab=cvs&doc=${r.id}`); router.refresh();
        } catch (ex) { setErr((ex as Error).message); }
      }); }}>
        <label htmlFor="cv-file" className="text-[12.5px] font-semibold text-secondary">File</label>
        <input id="cv-file" ref={input} type="file" accept=".pdf,.docx,.txt" onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-describedby="cv-help" className="text-sm file:mr-3 file:rounded-lg file:border file:border-line-strong file:bg-surface file:px-3 file:py-1.5 file:font-semibold" />
        <p id="cv-help" className="text-[12px] text-muted">Executables, archives, macro-enabled and HTML files are refused. Every file is scanned for malware before it is stored.</p>
        {err && <p role="alert" className="text-[13px] font-semibold text-danger">{err}</p>}
        <Button type="submit" variant="primary" icon="upload" loading={pending} disabled={!file}>Upload</Button>
      </form>
    </Panel>
  );
}
