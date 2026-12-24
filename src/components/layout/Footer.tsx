import Link from 'next/link';

export function Footer() {
  return (
    <footer className="mt-16 border-t border-kb-border bg-kb-surface">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-4 px-4 py-8 text-sm text-kb-fg-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div>
          <p className="font-heading text-xl tracking-wider text-kb-fg">
            KRIKBUZZ <span className="text-kb-primary">LIVE</span>
          </p>
          <p className="mt-0.5 text-xs text-kb-fg-muted">
            Authoritative cricket scoring, ball-by-ball replay, and match schedules.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-5 text-xs font-medium text-kb-fg-secondary">
          <Link href="/" className="hover:text-kb-primary">
            Match Centre
          </Link>
          <Link href="/login" className="hover:text-kb-primary">
            Sign in
          </Link>
          <Link href="/signup" className="hover:text-kb-primary">
            Create account
          </Link>
          <a href="/api/health" className="hover:text-kb-primary">
            API Health
          </a>
        </div>
      </div>
    </footer>
  );
}
