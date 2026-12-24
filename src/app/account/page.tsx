import type { Metadata } from 'next';
import { AccountClient } from '@/components/account/AccountClient';

export const metadata: Metadata = {
  title: 'Account',
  description: 'View your Krikbuzz Live account and prediction points.',
};

export default function AccountPage() {
  return <AccountClient />;
}
