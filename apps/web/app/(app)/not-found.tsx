import { ButtonLink, EmptyState, Panel } from '@/components/ui/primitives';

export default function NotFound() {
  return (
    <Panel className="mx-auto mt-6 max-w-xl">
      <EmptyState title="Record not found" body="It may have been deleted or merged, or your role may not include it. Search for it, or go back to Today." illustration="empty-candidates" action={<ButtonLink href="/today" size="sm" variant="primary">Go to Today</ButtonLink>} />
    </Panel>
  );
}
