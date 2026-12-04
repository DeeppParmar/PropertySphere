'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  Building2,
  Calendar,
  Compass,
  FileCheck2,
  Home,
  LogOut,
  ShieldCheck,
  UserCheck,
  Wrench,
} from 'lucide-react';
import {
  DEMO_ACCOUNTS,
  loginWithEmail,
  logoutSession,
  readSession,
  registerAccount,
  type AuthSession,
  type UserRole,
} from '@/lib/api';
import { formatRoleLabel, roleDefaultPath } from '@/lib/format';

interface NavItem {
  href: string;
  label: string;
  icon: typeof Home;
}

const ROLE_NAV: Record<UserRole, NavItem[]> = {
  prospective_tenant: [
    { href: '/', label: 'Find a home', icon: Compass },
    { href: '/applications', label: 'My applications', icon: FileCheck2 },
  ],
  active_tenant: [
    { href: '/tenant', label: 'My home & rent', icon: Home },
    { href: '/', label: 'Browse homes', icon: Compass },
  ],
  owner: [
    { href: '/owner', label: 'Portfolio & yield', icon: Building2 },
    { href: '/', label: 'Market listings', icon: Compass },
  ],
  broker: [
    { href: '/broker', label: 'Showings & leads', icon: Calendar },
    { href: '/', label: 'Public listings', icon: Compass },
  ],
  facility_manager: [
    { href: '/facility', label: 'Repairs & readiness', icon: Wrench },
  ],
  admin: [
    { href: '/admin', label: 'Platform governance', icon: ShieldCheck },
    { href: '/', label: 'Public directory', icon: Compass },
  ],
};

export function AppShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('prospect@propertysphere.local');
  const [password, setPassword] = useState('DemoPass123!');
  const [fullName, setFullName] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [busyEmail, setBusyEmail] = useState<string | null>(null);

  useEffect(() => {
    setSession(readSession());
    const sync = () => setSession(readSession());
    window.addEventListener('ps-session-change', sync);
    return () => window.removeEventListener('ps-session-change', sync);
  }, []);

  const navItems: NavItem[] = session
    ? ROLE_NAV[session.user.role]
    : [{ href: '/', label: 'Find a home', icon: Compass }];

  async function handleQuickSwitch(demoEmail: string) {
    setBusyEmail(demoEmail);
    setAuthError(null);
    try {
      const next = await loginWithEmail(demoEmail, 'DemoPass123!');
      setSession(next);
      router.push(roleDefaultPath(next.user.role));
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to switch demo account');
    } finally {
      setBusyEmail(null);
    }
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setBusyEmail(email);
    try {
      const next =
        authMode === 'login'
          ? await loginWithEmail(email, password)
          : await registerAccount({ email, password, fullName });
      setSession(next);
      setAuthModalOpen(false);
      router.push(roleDefaultPath(next.user.role));
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusyEmail(null);
    }
  }

  async function handleLogout() {
    await logoutSession();
    setSession(null);
    router.push('/');
  }

  return (
    <div className="min-h-screen flex flex-col bg-stone-50 text-ink">
      <header className="border-b hairline bg-white/95 sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-5 shrink-0">
            <Link href={session ? roleDefaultPath(session.user.role) : '/'} className="flex items-center gap-2 shrink-0 whitespace-nowrap">
              <span className="w-8 h-8 rounded-lg bg-forest text-white flex items-center justify-center">
                <Building2 className="w-4 h-4" strokeWidth={1.6} />
              </span>
              <span className="font-semibold text-[15px] tracking-tight text-ink">PropertySphere</span>
            </Link>

            <nav aria-label="Primary workspace navigation" className="hidden md:flex items-center gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-stone-100 text-ink border hairline'
                        : 'text-ink-secondary hover:text-ink hover:bg-stone-50'
                    }`}
                  >
                    <Icon className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden lg:flex items-center gap-1 bg-stone-100 p-1 rounded-lg border hairline">
              <span className="text-[11px] text-ink-muted px-1.5 whitespace-nowrap">Try role:</span>
              {DEMO_ACCOUNTS.map((acc) => {
                const isCurrent = session?.user.email === acc.email;
                return (
                  <button
                    key={acc.email}
                    type="button"
                    disabled={busyEmail === acc.email}
                    onClick={() => void handleQuickSwitch(acc.email)}
                    title={acc.summary}
                    className={`px-2 py-1 rounded-md text-[12px] font-medium whitespace-nowrap transition-colors ${
                      isCurrent
                        ? 'bg-white text-forest shadow-sm border hairline'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {formatRoleLabel(acc.role)}
                  </button>
                );
              })}
            </div>

            {session ? (
              <div className="flex items-center gap-2.5 shrink-0">
                <div className="text-right hidden xl:block whitespace-nowrap">
                  <div className="text-[13px] font-medium text-ink leading-tight">{session.user.fullName}</div>
                  <div className="text-[11px] text-ink-muted leading-tight">
                    {formatRoleLabel(session.user.role)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border hairline bg-white text-[12px] font-medium text-ink-secondary hover:text-ink whitespace-nowrap transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                  Sign out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-forest hover:bg-forest-hover text-white text-[13px] font-medium whitespace-nowrap transition-colors"
              >
                <UserCheck className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-8">
        <div className="mb-6 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <h1 className="text-[26px] font-semibold tracking-tight text-ink leading-snug">{title}</h1>
            <p className="text-[14px] text-ink-secondary mt-1">{subtitle}</p>
          </div>
          {session && (
            <div className="lg:hidden">
              <label className="sr-only" htmlFor="mobile-role-select">
                Switch demo role
              </label>
              <select
                id="mobile-role-select"
                value={session.user.email}
                onChange={(e) => void handleQuickSwitch(e.target.value)}
                className="px-3 py-2 rounded-lg border hairline bg-white text-[13px] text-ink"
              >
                {DEMO_ACCOUNTS.map((acc) => (
                  <option key={acc.email} value={acc.email}>
                    {acc.label} — {formatRoleLabel(acc.role)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {children}
      </main>

      <footer className="border-t hairline bg-white py-4 px-6">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-muted">
          <span>PropertySphere — Rental Lifecycle & Facility Operations</span>
          <span>Sandbox payments & e-signatures for demonstration only</span>
        </div>
      </footer>

      {authModalOpen && (
        <div className="fixed inset-0 z-50 bg-ink/35 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border hairline max-w-md w-full p-6 shadow-lg">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[18px] font-semibold text-ink">
                {authMode === 'login' ? 'Sign in to PropertySphere' : 'Create a Home Seeker account'}
              </h2>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="text-[13px] text-ink-muted hover:text-ink"
              >
                Close
              </button>
            </div>

            {authError && (
              <div className="mb-4 p-3 rounded-lg bg-terracotta-soft text-terracotta text-[13px]">{authError}</div>
            )}

            <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-4">
              {authMode === 'register' && (
                <div>
                  <label className="block text-[13px] font-medium text-ink mb-1">Full name</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Jordan Alvarez"
                    className="w-full px-3 py-2 rounded-lg border hairline text-[14px]"
                  />
                </div>
              )}
              <div>
                <label className="block text-[13px] font-medium text-ink mb-1">Email address</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border hairline text-[14px]"
                />
              </div>
              <div>
                <label className="block text-[13px] font-medium text-ink mb-1">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border hairline text-[14px]"
                />
              </div>
              <button
                type="submit"
                disabled={Boolean(busyEmail)}
                className="w-full py-2.5 rounded-lg bg-forest hover:bg-forest-hover text-white text-[14px] font-medium transition-colors"
              >
                {authMode === 'login' ? 'Sign in' : 'Create account'}
              </button>
            </form>

            <div className="mt-4 pt-4 border-t hairline text-[13px] text-ink-secondary flex items-center justify-between">
              <span>{authMode === 'login' ? 'New to PropertySphere?' : 'Already have an account?'}</span>
              <button
                type="button"
                onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
                className="text-forest font-medium hover:underline"
              >
                {authMode === 'login' ? 'Register as Home Seeker' : 'Sign in instead'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
