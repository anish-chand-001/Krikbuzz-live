import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MatchCentreClient } from '@/components/match/MatchCentreClient';
import { MatchCardSkeletonGrid } from '@/components/ui/States';

export const metadata: Metadata = {
  title: 'Matches',
  description: 'Browse live, upcoming, and completed cricket matches.',
};

export default function MatchesPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1280px] px-3 py-6 sm:px-6 sm:py-8">
          <div className="mb-6 h-24 animate-pulse rounded-xl bg-kb-elevated motion-reduce:animate-none" />
          <MatchCardSkeletonGrid count={3} />
        </div>
      }
    >
      <MatchCentreClient />
    </Suspense>
  );
}
