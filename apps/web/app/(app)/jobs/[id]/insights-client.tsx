'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { draftCloseOuts } from '@/app/(app)/actions/workflow';

export function CopyLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="mb-1 text-[12px] font-semibold text-secondary">{label}</p>
      <div className="flex items-start gap-2">
        <code className="block min-w-0 flex-1 break-words rounded-lg border border-line bg-subtle px-3 py-2 font-mono text-[12px] text-ink">{value}</code>
        <Button size="sm" icon={copied ? 'check' : 'copy'} onClick={async () => { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
    </div>
  );
}

export function CloseOutButton({ jobId }: { jobId: string }) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <Button variant="primary" icon="mail" loading={pending} onClick={() => start(async () => {
      const r = await draftCloseOuts(jobId);
      if (!r.ok) { toast({ tone: 'danger', title: 'Close-out drafts not created', body: r.error }); return; }
      const n = r.data?.drafted ?? 0;
      toast({ tone: n ? 'ok' : 'info', title: n ? `${n} close-out ${n === 1 ? 'draft' : 'drafts'} ready for review` : 'Nobody left to close out', body: n ? 'Review them in Outreach, Drafts. Nothing has been sent.' : 'Everyone contacted already has a draft or has left the pipeline.' });
      router.refresh();
    })}>Draft close-out messages</Button>
  );
}
