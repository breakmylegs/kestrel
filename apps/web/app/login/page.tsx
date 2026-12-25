import { redirect } from 'next/navigation';
import { getCtx } from '@/lib/server/session';
import { oidcConfigured } from '@/lib/server/oidc';
import { config } from '@kestrel/core';
import { Icon } from '@/components/ui/icon';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in' };

const ERRORS: Record<string, string> = {
  not_configured: 'Sign-in is not configured yet. An administrator must add the identity provider settings.',
  no_role: 'You signed in, but your account has no role in this workspace. Ask an administrator to grant one in the identity provider, then try again.',
  state: 'The sign-in link expired or was used already. Start again.',
  callback: 'The identity provider’s answer could not be verified. Nothing was changed. Try again.',
  rate_limited: 'Too many sign-in attempts from this network. Wait a few minutes and try again.',
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  if (await getCtx()) redirect('/today');
  const name = config().APP_NAME;
  const err = sp.error ? ERRORS[sp.error] ?? (sp.error.startsWith('idp_') ? 'The identity provider cancelled or refused the sign-in.' : 'Sign-in failed.') : null;
  const testAuth = config().TEST_AUTH === 'true' && config().NODE_ENV !== 'production';
  return (
    <main className="grid min-h-dvh lg:grid-cols-[1.15fr_1fr]">
      <section className="relative hidden overflow-hidden bg-rail p-10 text-white lg:flex lg:flex-col">
        <div aria-hidden className="absolute -right-32 -top-40 size-[520px] rounded-full bg-[radial-gradient(circle,var(--color-brand-400),transparent_65%)] opacity-55" />
        <div aria-hidden className="absolute -bottom-48 -left-24 size-[420px] rounded-full bg-[radial-gradient(circle,rgb(25_179_148/0.22),transparent_65%)]" />
        <div className="relative flex items-center gap-3">
          <img src="/brand/logo-mark.svg" alt="" className="size-10" />
          <div>
            <p className="text-lg font-bold leading-tight">{name}</p>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-rail-text/80">{config().APP_TAGLINE}</p>
          </div>
        </div>
        <div className="relative mt-auto max-w-[30rem]">
          <h1 className="text-[34px] font-extrabold leading-[1.1] tracking-[-0.02em]">Turn every candidate conversation into clear, reviewable evidence.</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-rail-text">Track outreach, CVs, calls, job criteria and recruiter decisions in one secure workbench. AI suggests; people decide.</p>
          <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-rail-text">
            <li className="flex items-center gap-2"><Icon name="shield" size={16} className="text-mint-500" />Single sign-on</li>
            <li className="flex items-center gap-2"><Icon name="lock" size={16} className="text-mint-500" />Encrypted candidate data</li>
            <li className="flex items-center gap-2"><Icon name="check" size={16} className="text-mint-500" />Evidence-first review</li>
          </ul>
        </div>
      </section>
      <section className="flex items-center justify-center bg-canvas px-4 py-10">
        <div className="w-full max-w-[400px]">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <img src="/brand/logo-mark.svg" alt="" className="size-9" />
            <p className="text-lg font-bold">{name}</p>
          </div>
          <h2 className="text-[26px] font-extrabold tracking-[-0.02em]">Welcome back</h2>
          <p className="mt-1.5 text-[14px] text-muted">Sign in with your organisation&rsquo;s identity provider. {name} does not store a password.</p>
          {sp.signed_out && <p role="status" className="mt-4 rounded-lg border border-ok/20 bg-ok-bg px-3 py-2 text-[13px] text-ok">You are signed out.</p>}
          {err && <p role="alert" className="mt-4 rounded-lg border border-danger/25 bg-danger-bg px-3 py-2 text-[13px] text-danger">{err}</p>}
          <a href="/api/auth/login" aria-disabled={!oidcConfigured()} className="mt-6 flex h-11 w-full items-center justify-center gap-2 rounded-[10px] bg-action text-sm font-semibold text-white shadow-sm transition-colors hover:bg-action-hover aria-disabled:pointer-events-none aria-disabled:opacity-50">
            <Icon name="shield" size={18} />Continue with single sign-on<Icon name="arrow-right" size={16} />
          </a>
          <div className="mt-5 flex gap-2.5 rounded-lg border border-line bg-surface p-3 text-[12.5px] text-muted">
            <Icon name="info" size={16} className="mt-0.5 text-faint" />
            <p>You will be redirected to ZITADEL. Multi-factor authentication and account recovery are managed by your organisation.</p>
          </div>
          {testAuth && (
            <div className="mt-6 rounded-lg border border-warn/30 bg-warn-bg p-3">
              <p className="text-[12.5px] font-bold text-warn">Test sign-in (development only)</p>
              <div className="mt-2 flex flex-wrap gap-2 text-[12.5px]">
                {['workspace_admin', 'recruiter', 'hiring_manager', 'read_only'].map((r) => <a key={r} className="rounded-md border border-line bg-surface px-2 py-1 font-semibold hover:bg-subtle" href={`/api/auth/test-login?role=${r}`}>{r.replace('_', ' ')}</a>)}
              </div>
            </div>
          )}
          <p className="mt-8 text-center text-[12px] text-faint">Need access? Contact your workspace administrator.</p>
        </div>
      </section>
    </main>
  );
}
