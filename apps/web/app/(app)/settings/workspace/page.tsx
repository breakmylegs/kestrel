import { eq, asc } from 'drizzle-orm';
import { schema } from '@kestrel/db';
import { can, workspaceSvc } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { Panel, StatusBadge } from '@/components/ui/primitives';
import { NoAccess } from '@/components/settings/no-access';
import { WorkspaceForm } from './workspace-form';
import { WorkspaceNameForm } from './name-form';

export const metadata = { title: 'Workspace settings' };

export default async function WorkspaceSettingsPage() {
  const ctx = await requireCtx();
  if (!can(ctx.actor, 'admin.settings')) return <NoAccess area="Workspace settings" />;
  const { db } = await boot();
  const ws = await workspaceSvc.getWorkspace(db, ctx.actor.workspaceId);
  const s = workspaceSvc.settingsOf(ws);
  const pipe = await workspaceSvc.defaultPipeline(db, ctx.actor.workspaceId);
  const stages = await db.select().from(schema.pipelineStage).where(eq(schema.pipelineStage.pipelineId, pipe.id)).orderBy(asc(schema.pipelineStage.position));
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Workspace name"><div className="p-4"><WorkspaceNameForm initial={ws.name} /></div></Panel>
      <Panel title="Workspace policy" subtitle={`${ws.name} · default time zone ${ws.timezone}`}>
        <div className="p-4">
          <WorkspaceForm initial={{ stalledDays: s.stalledDays, linkedinNoteLimit: s.linkedinNoteLimit, linkedinMessageLimit: s.linkedinMessageLimit, blockAiOnUnknownConsent: s.blockAiOnUnknownConsent, rawPayloadRetentionDays: s.rawPayloadRetentionDays, aiEnabled: s.aiEnabled }} />
        </div>
      </Panel>
      <Panel title="Pipeline stages" subtitle={`${pipe.name}. Stage definitions live in the database; reports use each stage's milestone, never its name.`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-[13px]">
            <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted"><th className="px-4 py-2">#</th><th className="px-2 py-2">Stage</th><th className="px-2 py-2">Kind</th><th className="px-4 py-2">Reporting milestone</th></tr></thead>
            <tbody className="divide-y divide-line">
              {stages.map((st) => (
                <tr key={st.id}>
                  <td className="px-4 py-2 tabular text-muted">{st.position + 1}</td>
                  <td className="px-2 py-2 font-semibold">{st.name}</td>
                  <td className="px-2 py-2"><StatusBadge tone={st.kind === 'open' ? 'info' : st.kind === 'hired' ? 'ok' : 'neutral'}>{st.kind.replace('_', ' ')}</StatusBadge></td>
                  <td className="px-4 py-2 text-secondary">{st.milestone ?? 'None'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
