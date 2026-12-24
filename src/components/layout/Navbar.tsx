'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Menu, X, LogIn, LogOut, UserPlus, Activity, Shield } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { ThemeToggle } from '@/components/theme/ThemeToggle';

interface NavUser {
  id: string;
  name: string;
  email: string;
  role: 'fan' | 'admin';
}

function BrandMark() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="14" cy="14" r="13" fill="#DC2626" />
      <path
        d="M8.5 4.5C11.5 9.5 11.5 18.5 8.5 23.5"
        stroke="#FFFFFF"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeDasharray="2 2"
      />
      <path
        d="M19.5 4.5C16.5 9.5 16.5 18.5 19.5 23.5"
        stroke="#FFFFFF"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeDasharray="2 2"
      />
    </svg>
  );
}

const NAV_LINKS = [
  { href: '/', label: 'Match Centre' },
  { href: '/#live-matches', label: 'Live' },
  { href: '/#upcoming-matches', label: 'Upcoming' },
  { href: '/#completed-matches', label: 'Results' },
] as const;

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [user, setUser] = useState<NavUser | null>(null);

  const loadMe = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) {
        setUser(null);
        return;
      }
      const data = await res.json();
      setUser(data?.user ?? null);
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    void loadMe();
  }, [pathname, loadMe]);

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    setUser(null);
    setMobileOpen(false);
    router.push('/');
    router.refresh();
  };

  return (
    <header
      className="sticky top-0 z-40 border-b border-kb-border backdrop-blur-md"
      style={{ backgroundColor: 'var(--color-header-bg)' }}
    >
      <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-2 px-3 sm:px-6">
        <Link
          href="/"
          className="flex min-w-0 shrink-0 cursor-pointer items-center gap-2 text-kb-fg transition-opacity hover:opacity-90"
        >
          <BrandMark />
          <span className="truncate font-heading text-xl tracking-wider text-kb-fg sm:text-2xl">
            KRIKBUZZ <span className="text-kb-primary">LIVE</span>
          </span>
        </Link>

        <nav aria-label="Primary navigation" className="hidden items-center gap-1 lg:flex">
          {NAV_LINKS.map(link => {
            const isActive = link.href === '/' && pathname === '/';
            return (
              <Link
                key={link.href}
                href={link.href}
                className={cn(
                  'cursor-pointer rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150',
                  isActive
                    ? 'bg-red-50 text-kb-primary dark:bg-red-950/60 dark:text-red-300'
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
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition-colors duration-150',
                pathname === '/admin'
                  ? 'bg-red-50 text-kb-primary dark:bg-red-950/60 dark:text-red-300'
                  : 'text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg'
              )}
            >
              <Shield className="h-4 w-4 text-kb-primary" aria-hidden="true" />
              Admin
            </Link>
          ) : null}
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          {/* Accessible on BOTH desktop and mobile without opening the drawer */}
          <ThemeToggle />

          <div className="hidden items-center gap-2 lg:flex">
            {user ? (
              <>
                <span className="max-w-[180px] truncate rounded-lg border border-kb-border bg-kb-elevated px-3 py-1.5 text-xs font-semibold text-kb-fg">
                  {user.name}{' '}
                  <span className="ml-1 uppercase text-kb-primary">({user.role})</span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-kb-border-strong bg-kb-surface px-3 py-1.5 text-sm font-semibold text-kb-fg transition-colors hover:bg-kb-elevated"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign out
                </button>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-kb-fg-secondary transition-colors duration-150 hover:bg-kb-elevated hover:text-kb-fg"
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Sign in
                </Link>
                <Link
                  href="/signup"
                  className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-kb-primary px-3.5 py-1.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-kb-primary-hover"
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  Sign up
                </Link>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMobileOpen(prev => !prev)}
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav-menu"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-kb-border text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg lg:hidden"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen ? (
        <div
          id="mobile-nav-menu"
          className="border-t border-kb-border bg-kb-surface px-4 py-3 lg:hidden"
        >
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {NAV_LINKS.map(link => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium text-kb-fg hover:bg-kb-elevated"
              >
                <Activity className="h-4 w-4 text-kb-primary" aria-hidden="true" />
                {link.label}
              </Link>
            ))}
            {user?.role === 'admin' ? (
              <Link
                href="/admin"
                onClick={() => setMobileOpen(false)}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold text-kb-fg hover:bg-kb-elevated"
              >
                <Shield className="h-4 w-4 text-kb-primary" aria-hidden="true" />
                Admin Console
              </Link>
            ) : null}
            <div className="mt-2 border-t border-kb-border pt-3">
              {user ? (
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-kb-border-strong bg-kb-elevated px-3 py-2 text-sm font-semibold text-kb-fg hover:opacity-90"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign out ({user.name})
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Link
                    href="/login"
                    onClick={() => setMobileOpen(false)}
                    className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-kb-border-strong bg-kb-elevated px-3 py-2 text-sm font-semibold text-kb-fg"
                  >
                    Sign in
                  </Link>
                  <Link
                    href="/signup"
                    onClick={() => setMobileOpen(false)}
                    className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-kb-primary px-3 py-2 text-sm font-semibold text-white hover:bg-kb-primary-hover"
                  >
                    Sign up
                  </Link>
                </div>
              )}
            </div>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
