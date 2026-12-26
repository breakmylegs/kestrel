'use client';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { getContactWarnings } from '@/app/(app)/actions/workflow';

type Warning = { level: 'block' | 'caution'; message: string };

/** Pre-send guard: reasons to pause before contacting this person (recent contact, a negative reply, another active
 *  process, a past withdrawal). Advice only; do-not-contact is also enforced on the server. */
export function ContactWarnings({ candidateId, candidateJobId }: { candidateId: string; candidateJobId: string | null }) {
  const [items, setItems] = useState<Warning[]>([]);
  useEffect(() => {
    let live = true;
    void getContactWarnings(candidateId, candidateJobId).then((r) => { if (live && r.ok) setItems(r.data ?? []); });
    return () => { live = false; };
  }, [candidateId, candidateJobId]);
  if (!items.length) return null;
  const block = items.some((w) => w.level === 'block');
  return (
    <div role="status" className={`mx-4 mb-3 rounded-[10px] border px-3.5 py-2.5 ${block ? 'border-danger/25 bg-danger-bg' : 'border-warn/25 bg-warn-bg'}`}>
      <p className={`flex items-center gap-2 text-[13px] font-bold ${block ? 'text-danger' : 'text-warn'}`}><Icon name="alert" size={16} />Before you send</p>
      <ul className="mt-1 list-disc pl-6 text-[12.5px] text-secondary">{items.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
    </div>
  );
}
