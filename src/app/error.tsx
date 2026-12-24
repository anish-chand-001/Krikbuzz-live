'use client';

import { useEffect } from 'react';
import { ErrorState } from '@/components/ui/States';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled page error:', error.message);
  }, [error]);

  return (
    <div className="mx-auto max-w-[720px] px-4 py-16 sm:px-6">
      <ErrorState
        title="Something went wrong"
        message="We ran into an unexpected error while rendering this page. Please try again."
        onRetry={reset}
        homeLink
      />
    </div>
  );
}
