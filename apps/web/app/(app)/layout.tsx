import { config, todaySvc, permissionsFor } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { Shell } from '@/components/shell/shell';
import { ToastProvider } from '@/components/ui/toast';
import { TipProvider } from '@/components/ui/overlays';
import { ROLE_LABEL } from '@/lib/format';
import { ThemeBackdrop } from '@/components/shell/theme-backdrop';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireCtx();
  const { db } = await boot();
  const counts = await todaySvc.navCounts(db, ctx.actor);
  const ws = (await db.query.workspace.findFirst({ where: (w, { eq }) => eq(w.id, ctx.actor.workspaceId) }))!;
  return (
    <>
      <meta name="csrf-token" content={ctx.csrf} />
      <ThemeBackdrop />
      <TipProvider>
        <ToastProvider>
          <Shell
            appName={config().APP_NAME}
            tagline={config().APP_TAGLINE}
            workspace={ws.name}
            user={{ name: ctx.user.name, role: ROLE_LABEL[ctx.actor.role] ?? ctx.actor.role, theme: ctx.user.theme }}
            counts={counts}
            perms={permissionsFor(ctx.actor)}
          >
            {children}
          </Shell>
        </ToastProvider>
      </TipProvider>
    </>
  );
}
