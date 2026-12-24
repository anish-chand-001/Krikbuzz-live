import Link from 'next/link';

const LINK_CLASS =
  'cursor-pointer text-xs font-medium text-kb-fg-secondary transition-colors duration-150 hover:text-kb-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg';

export function Footer() {
  return (
    <footer className="mt-12 border-t border-kb-border bg-kb-surface">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-4 px-4 pb-[calc(2rem+72px+env(safe-area-inset-bottom))] pt-7 text-sm text-kb-fg-muted sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:pb-8">
        <div>
          <p className="font-brand text-xl tracking-[0.06em] text-kb-fg">
            KRIKBUZZ <span className="text-kb-primary">LIVE</span>
          </p>
          <p className="mt-0.5 max-w-md text-xs leading-5 text-kb-fg-muted">
            Authoritative cricket scoring, ball-by-ball replay, and match schedules.
          </p>
        </div>
        <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Link href="/" className={LINK_CLASS}>
            Home
          </Link>
          <Link href="/matches" className={LINK_CLASS}>
            Matches
          </Link>
          <Link href="/chat" className={LINK_CLASS}>
            Chat
          </Link>
          <Link href="/account" className={LINK_CLASS}>
            Account
          </Link>
          <a href="/api/health" className={LINK_CLASS}>
            API Health
          </a>
        </nav>
      </div>
    </footer>
  );
}
