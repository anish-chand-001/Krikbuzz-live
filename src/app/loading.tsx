import { MatchCardSkeletonGrid } from '@/components/ui/States';

export default function Loading() {
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-10 sm:px-6">
      <div className="mb-8 space-y-3">
        <div className="h-10 w-64 max-w-full animate-pulse rounded bg-kb-elevated" />
        <div className="h-5 w-96 max-w-full animate-pulse rounded bg-kb-elevated" />
      </div>
      <MatchCardSkeletonGrid count={6} />
    </div>
  );
}
