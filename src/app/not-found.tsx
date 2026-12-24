import Link from 'next/link';
import { SearchX } from 'lucide-react';
import { EmptyState } from '@/components/ui/States';

export default function NotFound() {
  return (
    <div className="mx-auto max-w-[720px] px-4 py-12 sm:px-6 sm:py-16">
      <EmptyState
        icon={<SearchX className="h-6 w-6" aria-hidden="true" />}
        title="Page not found"
        description="The match or page you are looking for does not exist or may have moved."
        action={
          <Link
            href="/"
            className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg bg-kb-primary px-4 text-sm font-semibold text-kb-on-primary shadow-sm transition-colors hover:bg-kb-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg"
          >
            Back to Match Centre
          </Link>
        }
      />
    </div>
  );
}
