'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

export type AnalysisView = {
  id: string; kind: string; status: 'queued' | 'running' | 'succeeded' | 'failed'; errorText: string | null; output: unknown; coverage: number | null; version: number;
  model: string | null; humanReviewStatus: string; humanConclusion: string | null; createdAt: string;
  reviews: { itemPath: string; verdict: string; comment: string | null; reviewerName: string | null; createdAt: string }[];
};

/** Poll a queued AI analysis until it finishes (2 s interval, gives up politely after about 3 minutes). */
export function useAnalysis(initialId: string | null, initial?: AnalysisView | null) {
  const [id, setId] = useState<string | null>(initialId);
  const [data, setData] = useState<AnalysisView | null>(initial ?? null);
  const [stalled, setStalled] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async (aid: string) => {
    const r = await fetch(`/api/ai/analyses/${aid}`, { credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) return null;
    const j = (await r.json()) as AnalysisView;
    setData(j);
    return j;
  }, []);

  useEffect(() => {
    if (!id) return;
    let tries = 0, stop = false;
    setStalled(false);
    const tick = async () => {
      const j = await load(id);
      tries++;
      if (stop) return;
      if (j && (j.status === 'succeeded' || j.status === 'failed')) return;
      if (tries > 90) { setStalled(true); return; }
      timer.current = setTimeout(tick, 2000);
    };
    void tick();
    return () => { stop = true; clearTimeout(timer.current); };
  }, [id, load]);

  return { id, data, stalled, start: (newId: string) => { setData(null); setId(newId); }, reload: () => (id ? load(id) : Promise.resolve(null)) };
}
