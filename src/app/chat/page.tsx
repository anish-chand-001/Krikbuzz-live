import { ChatPageClient } from '@/components/match/ChatPageClient';

export default function ChatPage({
  searchParams,
}: {
  searchParams: { matchId?: string };
}) {
  return <ChatPageClient initialMatchId={searchParams.matchId ?? null} />;
}
