'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, ListFilter, MessageCircle, UserCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

const ITEMS = [
  { href: '/', label: 'Home', Icon: Home },
  { href: '/matches', label: 'Matches', Icon: ListFilter },
  { href: '/chat', label: 'Chat', Icon: MessageCircle },
  { href: '/account', label: 'Account', Icon: UserCircle2 },
] as const;

function isActive(href: (typeof ITEMS)[number]['href'], pathname: string) {
  if (href === '/') return pathname === '/';
  if (href === '/matches') return pathname === '/matches' || pathname.startsWith('/matches/');
  if (href === '/chat') return pathname === '/chat';
  return pathname === '/account' || pathname === '/login' || pathname === '/signup' || pathname.startsWith('/admin');
}

/** Primary mobile destinations. Match status choices remain filters inside Matches. */
export function MobileNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Primary mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-kb-border pb-[env(safe-area-inset-bottom)] lg:hidden"
      style={{ backgroundColor: 'var(--color-header-bg)' }}
    >
      <ul className="relative mx-auto grid min-h-[60px] max-w-lg grid-cols-4">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-1 left-0 w-1/4 rounded-full bg-kb-live-bg transition-transform duration-300 ease-out motion-reduce:transition-none"
          style={{
            transform: `translateX(${Math.max(0, ITEMS.findIndex(item => isActive(item.href, pathname))) * 100}%)`,
          }}
        />
        {ITEMS.map(({ href, label, Icon }) => {
          const active = isActive(href, pathname);
        const matchId = pathname.startsWith('/matches/') ? pathname.split('/')[2] : null;
        const destination =
          href === '/chat' && matchId
            ? `/chat?matchId=${encodeURIComponent(decodeURIComponent(matchId))}`
            : href;
          return (
            <li key={href} className="min-w-0">
              <Link
                href={destination}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative z-10 flex min-h-[60px] cursor-pointer touch-manipulation flex-col items-center justify-center gap-1 px-2 text-xs font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-kb-ring',
                  active ? 'text-kb-live-ink' : 'text-kb-fg-muted hover:text-kb-fg'
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-12 items-center justify-center rounded-full transition-colors duration-200',
                    'bg-transparent'
                  )}
                >
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <span>{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
