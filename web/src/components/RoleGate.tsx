'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { DEMO_ACCOUNTS, loginWithEmail, readSession, type AuthSession, type UserRole } from '@/lib/api';
import { formatRoleLabel, roleDefaultPath } from '@/lib/format';

export function RoleGate({
  allowedRoles,
  workspaceName,
  children,
}: {
  allowedRoles: UserRole[];
  workspaceName: string;
  children: (session: AuthSession) => React.ReactNode;
}) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setSession(readSession());
    setReady(true);
    const sync = () => setSession(readSession());
    window.addEventListener('ps-session-change', sync);
    return () => window.removeEventListener('ps-session-change', sync);
  }, []);

  if (!ready) {
    return <div className="bg-white rounded-xl border hairline p-8 text-[14px] text-ink-secondary">Loading workspace...</div>;
  }

  if (!session || !allowedRoles.includes(session.user.role)) {
    const suggested = DEMO_ACCOUNTS.find((a) => allowedRoles.includes(a.role));
    return (
      <div className="bg-white rounded-xl border hairline p-8 max-w-xl">
        <div className="flex items-center gap-2.5 text-ink font-semibold text-[16px]">
          <Lock className="w-4 h-4 text-terracotta" strokeWidth={1.6} />
          {workspaceName} requires {allowedRoles.map(formatRoleLabel).join(' or ')} access
        </div>
        <p className="text-[14px] text-ink-secondary mt-2">
          {session
            ? `You are currently signed in as ${session.user.fullName} (${formatRoleLabel(session.user.role)}). Each role has its own dedicated workspace.`
            : 'Sign in with a matching account or use the quick role switcher to preview this workspace.'}
        </p>
        <div className="flex flex-wrap items-center gap-3 mt-5">
          {suggested && (
            <button
              type="button"
              onClick={() => void loginWithEmail(suggested.email, 'DemoPass123!')}
              className="px-4 py-2 rounded-lg bg-forest hover:bg-forest-hover text-white text-[13px] font-medium transition-colors"
            >
              Switch to {suggested.label} ({formatRoleLabel(suggested.role)})
            </button>
          )}
          {session && (
            <Link
              href={roleDefaultPath(session.user.role)}
              className="px-4 py-2 rounded-lg border hairline bg-stone-50 text-[13px] font-medium text-ink hover:bg-stone-100"
            >
              Go to my workspace
            </Link>
          )}
        </div>
      </div>
    );
  }

  return <>{children(session)}</>;
}
