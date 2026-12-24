import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth/AuthForm';

export const metadata: Metadata = {
  title: 'Create account',
  description: 'Create a free Krikbuzz Live fan account.',
};

export default function SignupPage() {
  return <AuthForm mode="signup" />;
}
