import type { Metadata } from 'next';
import { MatchDetailClient } from '@/components/match/MatchDetailClient';

export const metadata: Metadata = {
  title: 'Match Centre',
  description: 'Authoritative cricket score and ball-by-ball replay.',
};

export default function MatchDetailPage({ params }: { params: { id: string } }) {
  return <MatchDetailClient matchId={params.id} />;
}
