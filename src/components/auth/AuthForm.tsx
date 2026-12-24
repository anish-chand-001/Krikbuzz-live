'use client';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import type { ApiErrorEnvelope, PublicUser } from '@/types/api';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Alert';
import { cn } from '@/lib/utils/cn';

const LINK_CLASS =
  'cursor-pointer font-semibold text-kb-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg rounded-sm';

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
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const focusFirstInvalid = (errs: Record<string, string>) => {
    if (errs.name) nameRef.current?.focus();
    else if (errs.email) emailRef.current?.focus();
    else if (errs.password) passwordRef.current?.focus();
  };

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
    if (Object.keys(errs).length > 0) focusFirstInvalid(errs);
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
        router.push('/account');
        router.refresh();
      }, 600);
    } catch {
      setErrorMessage('Network error. Please verify your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[460px] flex-col px-3 py-6 sm:px-6 sm:py-12">
      <div className="kb-card p-5 sm:p-7">
        <div className="mb-5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-kb-primary">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {isSignup ? 'Join Krikbuzz Live' : 'Welcome Back'}
          </p>
          <h1 className="mt-1 text-3xl font-bold leading-tight tracking-tight text-kb-fg sm:text-4xl">
            {isSignup ? 'Create Fan Account' : 'Sign In'}
          </h1>
          <p className="mt-1.5 text-sm leading-6 text-kb-fg-muted">
            {isSignup
              ? 'Create your account to follow matches, predict overs, and chat live.'
              : 'Sign in with your Krikbuzz Live email and password.'}
          </p>
        </div>

        {successUser ? (
          <Alert variant="success" role="status">
            <p className="font-semibold">
              {isSignup ? 'Account created!' : 'Signed in successfully!'}
            </p>
            <p className="mt-0.5">Welcome, {successUser.name}. Opening your account…</p>
          </Alert>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {errorMessage ? (
              <Alert variant="danger" role="alert">
                <span>{errorMessage}</span>
              </Alert>
            ) : null}

            {isSignup ? (
              <div>
                <label htmlFor="auth-name" className="kb-label">
                  Full name
                </label>
                <input
                  ref={nameRef}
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
                  className="kb-input mt-1.5"
                />
                {fieldErrors.name ? (
                  <p id="auth-name-error" className="mt-1.5 flex items-start gap-1 text-xs font-medium text-kb-danger">
                    <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {fieldErrors.name}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div>
              <label htmlFor="auth-email" className="kb-label">
                Email address
              </label>
              <input
                ref={emailRef}
                id="auth-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? 'auth-email-error' : undefined}
                placeholder="you@example.com"
                className="kb-input mt-1.5"
              />
              {fieldErrors.email ? (
                <p id="auth-email-error" className="mt-1.5 flex items-start gap-1 text-xs font-medium text-kb-danger">
                  <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {fieldErrors.email}
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="auth-password" className="kb-label">
                Password
              </label>
              <div className="relative mt-1.5">
                <input
                  ref={passwordRef}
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
                  className="kb-input pr-12"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(prev => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  className="absolute inset-y-0 right-0 inline-flex w-11 cursor-pointer touch-manipulation items-center justify-center rounded-r-lg text-kb-fg-muted transition-colors hover:text-kb-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {fieldErrors.password ? (
                <p id="auth-password-error" className="mt-1.5 flex items-start gap-1 text-xs font-medium text-kb-danger">
                  <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {fieldErrors.password}
                </p>
              ) : isSignup ? (
                <p id="auth-password-hint" className="mt-1.5 text-xs leading-5 text-kb-fg-muted">
                  Use at least 10 characters. Passwords are securely hashed with Argon2id.
                </p>
              ) : null}
            </div>

            <Button
              type="submit"
              className="w-full"
              size="lg"
              loading={submitting}
              loadingText={isSignup ? 'Creating account…' : 'Signing in…'}
            >
              {isSignup ? (
                <>
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Create account
                </>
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
              <Link href="/login" className={LINK_CLASS}>
                Sign in
              </Link>
            </>
          ) : (
            <>
              New to Krikbuzz Live?{' '}
              <Link href="/signup" className={LINK_CLASS}>
                Create a fan account
              </Link>
            </>
          )}
        </p>

        <p
          className={cn(
            'mt-4 border-t border-kb-border pt-4 text-center text-xs leading-5 text-kb-fg-muted'
          )}
        >
          Protected with HTTP-only session cookies. Tokens are never stored in browser storage.
        </p>
      </div>
    </div>
  );
}
