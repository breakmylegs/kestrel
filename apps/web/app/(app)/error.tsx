'use client';
import { useEffect } from 'react';
import { Button, ButtonLink, EmptyState, Panel } from '@/components/ui/primitives';

/** Error boundary for the workspace: names the failure, says nothing was changed by viewing, offers recovery. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { /* the server has logged it with the digest; nothing sensitive is shown here */ }, [error]);
  return (
    <Panel className="mx-auto mt-6 max-w-xl">
      <EmptyState
        title="This page could not be loaded"
        body={`Something went wrong while loading it. Viewing a page never changes data. Try again, or go back to Today.${error.digest ? ` Reference: ${error.digest}` : ''}`}
        action={<div className="flex gap-2"><Button variant="primary" size="sm" onClick={reset}>Try again</Button><ButtonLink href="/today" size="sm">Go to Today</ButtonLink></div>}
      />
    </Panel>
  );
}
