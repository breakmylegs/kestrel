import { EmptyState, Panel } from '@/components/ui/primitives';

export function NoAccess({ area }: { area: string }) {
  return (
    <Panel>
      <EmptyState title={`${area} is limited to workspace administrators`} body="Your role does not include this area. Ask a workspace administrator if you need a change made here." />
    </Panel>
  );
}
