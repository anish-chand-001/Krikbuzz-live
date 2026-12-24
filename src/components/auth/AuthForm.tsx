'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react';
import type { ApiErrorEnvelope, PublicUser } from '@/types/api';
import { Button } from '@/components/ui/States';

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const router = useRouter();
  const isSignup = mode === 'signup';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [successUser, setSuccessUser] = useState<PublicUser | null>(null);

  const validateClient = (): boolean => {
    const errs: Record<string, string> = {};
    if (isSignup) {
      const trimmedName = name.trim();
      if (!trimmedName) errs.name = 'Please enter your name.';
      else if (trimmedName.length > 80) errs.name = 'Name must be 80 characters or fewer.';
    }
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errs.email = 'Please enter a valid email address.';
    }
    if (isSignup) {
      if (password.length < 10) {
        errs.password = 'Password must be at least 10 characters.';
      } else if (password.length > 128) {
        errs.password = 'Password must be 128 characters or fewer.';
      }
    } else if (!password) {
      errs.password = 'Please enter your password.';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    if (!validateClient()) return;

    setSubmitting(true);
    try {
      const endpoint = isSignup ? '/api/auth/signup' : '/api/auth/login';
      const payload = isSignup
        ? { name: name.trim(), email: email.trim(), password }
        : { email: email.trim(), password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });

      const body = await res.json().catch(() => null);

      if (!res.ok) {
        const apiErr = body as ApiErrorEnvelope | null;
        const detailsMap: Record<string, string> = {};
        if (Array.isArray(apiErr?.error?.details)) {
          for (const d of apiErr.error.details) {
            if (d.field && d.reason) detailsMap[d.field] = d.reason;
          }
        }
        setFieldErrors(detailsMap);
        setErrorMessage(
          apiErr?.error?.message ||
            (res.status === 429
              ? 'Too many attempts. Please wait a few minutes and try again.'
              : 'Authentication failed. Please check your details and try again.')
        );
        return;
      }

      const user = (body?.user ?? null) as PublicUser | null;
      setSuccessUser(user);
      setPassword('');
      setTimeout(() => {
        router.push('/');
        router.refresh();
      }, 600);
    } catch {
      setErrorMessage('Network error. Please verify your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-3 py-10 sm:px-6 sm:py-16">
      <div className="rounded-2xl border border-kb-border bg-kb-surface p-5 shadow-sm sm:p-8">
        <div className="mb-6">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-kb-primary">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {isSignup ? 'Join Krikbuzz Live' : 'Welcome Back'}
          </p>
          <h1 className="mt-1 font-heading text-3xl tracking-wide text-kb-fg sm:text-4xl">
            {isSignup ? 'Create Fan Account' : 'Sign In'}
          </h1>
          <p className="mt-1.5 text-sm text-kb-fg-muted">
            {isSignup
              ? 'Create your account to follow matches, predict overs, and chat live.'
              : 'Sign in with your Krikbuzz Live email and password.'}
          </p>
        </div>

        {successUser ? (
          <div
            role="status"
            className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
          >
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                {isSignup ? 'Account created!' : 'Signed in successfully!'}
              </p>
              <p className="mt-0.5">
                Welcome, {successUser.name}. Redirecting to Match Centre…
              </p>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {errorMessage ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-kb-primary" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            ) : null}

            {isSignup ? (
              <div>
                <label htmlFor="auth-name" className="block text-sm font-medium text-kb-fg-secondary">
                  Full name
                </label>
                <input
                  id="auth-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.name)}
                  aria-describedby={fieldErrors.name ? 'auth-name-error' : undefined}
                  placeholder="Rohit Sharma"
                  className="mt-1.5 block min-h-[42px] w-full rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg placeholder:text-kb-fg-muted shadow-sm focus:border-kb-primary focus:ring-kb-primary"
                />
                {fieldErrors.name ? (
                  <p id="auth-name-error" className="mt-1 text-xs font-medium text-red-700 dark:text-red-300">
                    {fieldErrors.name}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div>
              <label htmlFor="auth-email" className="block text-sm font-medium text-kb-fg-secondary">
                Email address
              </label>
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? 'auth-email-error' : undefined}
                placeholder="you@example.com"
                className="mt-1.5 block min-h-[42px] w-full rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg placeholder:text-kb-fg-muted shadow-sm focus:border-kb-primary focus:ring-kb-primary"
              />
              {fieldErrors.email ? (
                <p id="auth-email-error" className="mt-1 text-xs font-medium text-red-700 dark:text-red-300">
                  {fieldErrors.email}
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-sm font-medium text-kb-fg-secondary">
                Password
              </label>
              <div className="relative mt-1.5">
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isSignup ? 'new-password' : 'current-password'}
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={
                    fieldErrors.password
                      ? 'auth-password-error'
                      : isSignup
                        ? 'auth-password-hint'
                        : undefined
                  }
                  placeholder={isSignup ? 'Minimum 10 characters' : 'Enter your password'}
                  className="block min-h-[42px] w-full rounded-lg border-kb-border-strong bg-kb-input pr-10 text-sm text-kb-fg placeholder:text-kb-fg-muted shadow-sm focus:border-kb-primary focus:ring-kb-primary"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(prev => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 flex cursor-pointer items-center px-3 text-kb-fg-muted hover:text-kb-fg"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {fieldErrors.password ? (
                <p id="auth-password-error" className="mt-1 text-xs font-medium text-red-700 dark:text-red-300">
                  {fieldErrors.password}
                </p>
              ) : isSignup ? (
                <p id="auth-password-hint" className="mt-1 text-xs text-kb-fg-muted">
                  Use at least 10 characters. Passwords are securely hashed with Argon2id.
                </p>
              ) : null}
            </div>

            <Button type="submit" disabled={submitting} className="w-full" size="lg">
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  {isSignup ? 'Creating account…' : 'Signing in…'}
                </>
              ) : isSignup ? (
                'Create account'
              ) : (
                'Sign in'
              )}
            </Button>
          </form>
        )}

        <p className="mt-6 text-center text-sm text-kb-fg-muted">
          {isSignup ? (
            <>
              Already have an account?{' '}
              <Link href="/login" className="font-semibold text-kb-primary hover:underline">
                Sign in
              </Link>
            </>
          ) : (
            <>
              New to Krikbuzz Live?{' '}
              <Link href="/signup" className="font-semibold text-kb-primary hover:underline">
                Create a fan account
              </Link>
            </>
          )}
        </p>

        <p className="mt-4 border-t border-kb-border pt-4 text-center text-xs text-kb-fg-muted">
          Protected with HTTP-only session cookies. Tokens are never stored in browser storage.
        </p>
      </div>
    </div>
  );
}
