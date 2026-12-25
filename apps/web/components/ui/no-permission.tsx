import { ButtonLink, EmptyState, Panel } from './primitives';

/** Shown when the signed-in role lacks a permission. The server has already refused the action itself. */
export function NoPermission({ what, back = '/today' }: { what: string; back?: string }) {
  return (
    <Panel className="mx-auto mt-6 max-w-xl">
      <EmptyState title={`Your role cannot ${what}`} body="Ask a workspace administrator if you need this. Nothing has been changed." action={<ButtonLink href={back} size="sm">Go back</ButtonLink>} />
    </Panel>
  );
}
