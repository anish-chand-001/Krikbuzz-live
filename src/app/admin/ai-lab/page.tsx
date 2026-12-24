import type { Metadata } from 'next';
import { AiLabClient } from '@/components/admin/AiLabClient';

export const metadata: Metadata = {
  title: 'Gnani AI Lab',
  description: 'Admin-only interface to test live Gnani Evon requests and safe diagnostics.',
};

export default function AdminAiLabPage() {
  return <AiLabClient />;
}
