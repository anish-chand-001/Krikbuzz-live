import { MatchCardSkeletonGrid } from '@/components/ui/States';

export default function Loading() {
  return (
    <div className="mx-auto max-w-[1280px] px-3 py-4 sm:px-6 sm:py-8">
      <div className="mb-6 space-y-3 rounded-xl border border-kb-border bg-kb-surface p-4 sm:p-6">
        <div className="h-4 w-40 animate-pulse rounded bg-kb-elevated motion-reduce:animate-none" />
        <div className="h-9 w-64 max-w-full animate-pulse rounded bg-kb-elevated motion-reduce:animate-none" />
        <div className="h-4 w-96 max-w-full animate-pulse rounded bg-kb-elevated motion-reduce:animate-none" />
      </div>
      <MatchCardSkeletonGrid count={3} />
    </div>
  );
}
