import Link from 'next/link';
import { SearchX } from 'lucide-react';
import { EmptyState } from '@/components/ui/States';

export default function NotFound() {
  return (
    <div className="mx-auto max-w-[720px] px-4 py-16 sm:px-6">
      <EmptyState
        icon={<SearchX className="h-6 w-6" aria-hidden="true" />}
        title="Page not found"
        description="The match or page you are looking for does not exist or may have moved."
        action={
          <Link
            href="/"
            className="inline-flex cursor-pointer items-center rounded-lg bg-kb-primary px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-kb-primary-hover"
          >
            Back to Match Centre
          </Link>
        }
      />
    </div>
  );
}
