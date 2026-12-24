import type { Metadata } from 'next';
import { AdminConsoleClient } from '@/components/admin/AdminConsoleClient';

export const metadata: Metadata = {
  title: 'Admin Console',
  description: 'Manage teams, matches, tosses, and live ball simulation.',
};

export default function AdminPage() {
  return <AdminConsoleClient />;
}
