'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LogIn, LogOut, RefreshCw, Shield, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils/cn';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { useSession } from '@/components/auth/SessionProvider';
import { DemoModeControl } from '@/components/demo/DemoModeControl';

const NAV_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/matches', label: 'Matches' },
  { href: '/chat', label: 'Chat' },
  { href: '/account', label: 'Account' },
] as const;

const FOCUS_LINK =
  'cursor-pointer rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg';

function isAccountArea(pathname: string) {
  return pathname === '/account' || pathname === '/login' || pathname === '/signup' || pathname.startsWith('/admin');
}

function isNavActive(href: (typeof NAV_LINKS)[number]['href'], pathname: string) {
  if (href === '/') return pathname === '/';
  if (href === '/matches') return pathname === '/matches' || pathname.startsWith('/matches/');
  if (href === '/chat') return pathname === '/chat';
  return href === '/account' && isAccountArea(pathname);
}

function BrandMark() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="14" cy="14" r="13" fill="var(--color-primary)" />
      <path
        d="M8.5 4.5C11.5 9.5 11.5 18.5 8.5 23.5"
        stroke="var(--color-on-primary)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeDasharray="2 2"
      />
      <path
        d="M19.5 4.5C16.5 9.5 16.5 18.5 19.5 23.5"
        stroke="var(--color-on-primary)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeDasharray="2 2"
      />
    </svg>
  );
}

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, clearUser } = useSession();
  const [refreshingMatches, setRefreshingMatches] = useState(false);

  const refreshMatches = () => {
    if (refreshingMatches) return;
    setRefreshingMatches(true);
    let finished = false;
    const complete = () => {
      if (finished) return;
      finished = true;
      setRefreshingMatches(false);
    };
    window.dispatchEvent(
      new CustomEvent('krikbuzz:refresh-matches', { detail: { complete } })
    );
    window.setTimeout(complete, 8000);
  };

  const handleLogout = async () => {
    const response = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (!response.ok) return;
    clearUser();
    router.push('/');
    router.refresh();
  };

  return (
    <header
      className="sticky top-0 z-40 border-b border-kb-border pt-[env(safe-area-inset-top)]"
      style={{ backgroundColor: 'var(--color-header-bg)' }}
    >
      <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-3 px-3 sm:px-6">
        <Link
          href="/"
          aria-label="Krikbuzz Live home"
          className={cn('flex min-w-0 shrink-0 items-center gap-2 text-kb-fg', FOCUS_LINK)}
        >
          <BrandMark />
          <span className="truncate font-brand text-xl tracking-[0.06em] text-kb-fg sm:text-2xl">
            KRIKBUZZ <span className="text-kb-primary">LIVE</span>
          </span>
        </Link>

        <nav aria-label="Primary navigation" className="hidden items-center gap-1 lg:flex">
          {NAV_LINKS.map(link => {
            const active = isNavActive(link.href, pathname);
            const matchId = pathname.startsWith('/matches/') ? pathname.split('/')[2] : null;
            const destination =
              link.href === '/chat' && matchId
                ? `/chat?matchId=${encodeURIComponent(decodeURIComponent(matchId))}`
                : link.href;
            return (
              <Link
                key={link.href}
                href={destination}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  FOCUS_LINK,
                  'px-3 py-2 text-sm font-semibold',
                  active
                    ? 'bg-kb-live-bg text-kb-live-ink'
                    : 'text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg'
                )}
              >
                {link.label}
              </Link>
            );
          })}
          {user?.role === 'admin' ? (
            <Link
              href="/admin"
              aria-current={pathname.startsWith('/admin') ? 'page' : undefined}
              className={cn(
                FOCUS_LINK,
                'inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold',
                pathname.startsWith('/admin')
                  ? 'bg-kb-live-bg text-kb-live-ink'
                  : 'text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg'
              )}
            >
              <Shield className="h-4 w-4" aria-hidden="true" />
              Admin
            </Link>
          ) : null}
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <DemoModeControl />
          <ThemeToggle />
          {pathname === '/matches' ? (
            <button
              type="button"
              onClick={refreshMatches}
              disabled={refreshingMatches}
              aria-label="Refresh matches"
              title="Refresh matches"
              className="inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-full border border-kb-border-strong bg-kb-surface px-3 text-sm font-semibold text-kb-fg transition-colors hover:bg-kb-elevated disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg"
            >
              <RefreshCw
                className={cn('h-4 w-4', refreshingMatches && 'animate-spin')}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          ) : null}
          <div className="hidden items-center gap-2 lg:flex">
            {user ? (
              <>
                <Link
                  href="/account"
                  className={cn(
                    FOCUS_LINK,
                    'max-w-[180px] truncate border border-kb-border bg-kb-elevated px-3 py-2 text-xs font-semibold text-kb-fg hover:border-kb-border-strong'
                  )}
                >
                  {user.name}
                  <span className="ml-1 uppercase text-kb-fg-muted">({user.role})</span>
                </Link>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className={cn(
                    FOCUS_LINK,
                    'inline-flex min-h-[40px] items-center gap-1.5 border border-kb-border-strong bg-kb-surface px-3 text-sm font-semibold text-kb-fg hover:bg-kb-elevated'
                  )}
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign out
                </button>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className={cn(
                    FOCUS_LINK,
                    'inline-flex min-h-[40px] items-center gap-1.5 px-3 text-sm font-semibold text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg'
                  )}
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Sign in
                </Link>
                <Link
                  href="/signup"
                  className={cn(
                    FOCUS_LINK,
                    'inline-flex min-h-[40px] items-center gap-1.5 bg-kb-primary px-3.5 text-sm font-semibold text-kb-on-primary hover:bg-kb-primary-hover'
                  )}
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  Sign up
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
